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

// ============================================================================
// Standard google.maps.Marker SVG Data-URI Builders (Zero mapId / AdvancedMarker)
// ============================================================================

export interface EncodedSvgMarkerIcon {
  url: string;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
}

const SVG_ICON_CACHE = new Map<string, EncodedSvgMarkerIcon>();
const SVG_ICON_CACHE_MAX = 600;

function cacheSvgIcon(
  cacheKey: string,
  icon: EncodedSvgMarkerIcon
): EncodedSvgMarkerIcon {
  if (SVG_ICON_CACHE.size >= SVG_ICON_CACHE_MAX) {
    const firstKey = SVG_ICON_CACHE.keys().next().value;
    if (firstKey !== undefined) {
      SVG_ICON_CACHE.delete(firstKey);
    }
  }
  SVG_ICON_CACHE.set(cacheKey, icon);
  return icon;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function toSvgDataUri(svgString: string): string {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svgString)}`;
}

// Crisp 24x24 Lucide-style inner vector strokes for every category & civic icon key
const PIN_GLYPH_SVG_PATHS: Record<string, string> = {
  'heart-pulse':
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  hospital:
    '<path d="M12 6v4"/><path d="M14 14h-4"/><path d="M14 18h-4"/><path d="M14 8h-4"/><path d="M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18"/>',
  stethoscope:
    '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  pill:
    '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  ambulance:
    '<path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14"/><path d="M8 8v4"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  'shield-alert':
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  shield:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  landmark:
    '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  'graduation-cap':
    '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  school:
    '<path d="M14 22v-4a2 2 0 1 0-4 0v4"/><path d="m18 10 4 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8l4-2"/><path d="M18 5v17"/><path d="m4 6 8-4 8 4"/><path d="M6 5v17"/><circle cx="12" cy="9" r="2"/>',
  'book-open':
    '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  church:
    '<path d="M10 9h4"/><path d="M12 7v5"/><path d="M14 22v-4a2 2 0 0 0-4 0v4"/><path d="M18 22V5.618a1 1 0 0 0-.553-.894l-4.553-2.277a2 2 0 0 0-1.788 0L6.553 4.724A1 1 0 0 0 6 5.618V22"/><path d="m18 7 3.447 1.724a1 1 0 0 1 .553.894V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9.618a1 1 0 0 1 .553-.894L6 7"/>',
  'building-2':
    '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  building:
    '<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  droplets:
    '<path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/>',
  bus: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  'car-taxi-front':
    '<path d="M10 2h4"/><path d="m21 8-2 2-1.5-3.7A2 2 0 0 0 15.646 5H8.4a2 2 0 0 0-1.903 1.257L5 10 3 8"/><path d="M7 14h.01"/><path d="M17 14h.01"/><rect width="18" height="8" x="3" y="10" rx="2"/><path d="M5 18v2"/><path d="M19 18v2"/>',
  bike: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  truck:
    '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  printer:
    '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  calendar:
    '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  trophy:
    '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  'shopping-bag':
    '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  'shopping-cart':
    '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  store:
    '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>',
  'utensils-crossed':
    '<path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/>',
  utensils:
    '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  coffee:
    '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  pizza:
    '<path d="M15 11h.01"/><path d="M11 15h.01"/><path d="M16 16h.01"/><path d="m2 16 20 6-6-20A20 20 0 0 0 2 16"/><path d="M5.71 17.11a17.04 17.04 0 0 1 11.4-11.4"/>',
  cake: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/>',
  'chef-hat':
    '<path d="M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1Z"/><path d="M6 17h12"/>',
  bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  hotel:
    '<path d="M10 22v-6.57"/><path d="M12 11h.01"/><path d="M12 7h.01"/><path d="M14 15.43V22"/><path d="M15 16a5 5 0 0 0-6 0"/><path d="M16 11h.01"/><path d="M16 7h.01"/><path d="M8 11h.01"/><path d="M8 7h.01"/><rect x="4" y="2" width="16" height="20" rx="2"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  briefcase:
    '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  wrench:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  hammer:
    '<path d="m15 12-8.373 8.373a1 1 0 1 1-3-3L12 9"/><path d="m18 15 4-4"/><path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172V7l-2.26-2.26a6 6 0 0 0-4.202-1.756L9 2.96l.92.82A6.18 6.18 0 0 1 12 8.4V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5"/>',
  scissors:
    '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  smartphone:
    '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  laptop:
    '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
  wallet:
    '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  banknote:
    '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  scale:
    '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  phone:
    '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  trees:
    '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/>',
  mountain: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  flame:
    '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  fuel: '<line x1="3" x2="15" y1="22" y2="22"/><line x1="4" x2="14" y1="9" y2="9"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5"/>',
  package:
    '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  'map-pin':
    '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  sparkles:
    '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  music:
    '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  camera:
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  megaphone:
    '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  newspaper:
    '<path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6Z"/>',
  heart:
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  shirt:
    '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  'hard-hat':
    '<path d="M2 18a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v2z"/><path d="M10 10V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5"/><path d="M4 15v-3a6 6 0 0 1 6-6h0"/><path d="M14 6h0a6 6 0 0 1 6 6v3"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  globe:
    '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
};

function resolvePinGlyphMarkup(
  rawIconKey: string,
  strokeColor: string,
  cx: number,
  cy: number,
  iconSize: number
): string {
  const key = (rawIconKey || '').trim();
  // Support custom emoji keys directly inside SVG
  if (key && !/[a-zA-Z]/.test(key) && /\p{Extended_Pictographic}/u.test(key)) {
    const fontSize = Math.round(iconSize * 0.92);
    return `<text x="${cx}" y="${cy + Math.round(fontSize * 0.36)}" text-anchor="middle" font-size="${fontSize}">${escapeXml(key)}</text>`;
  }

  const normalized = key
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase();

  const innerPaths =
    PIN_GLYPH_SVG_PATHS[normalized] ||
    PIN_GLYPH_SVG_PATHS[normalized.replace(/-days$/, '')] ||
    PIN_GLYPH_SVG_PATHS['map-pin'];

  const scale = Number((iconSize / 24).toFixed(4));
  const tx = Number((cx - iconSize / 2).toFixed(2));
  const ty = Number((cy - iconSize / 2).toFixed(2));

  return `<g transform="translate(${tx} ${ty}) scale(${scale})" fill="none" stroke="${escapeXml(strokeColor)}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${innerPaths}</g>`;
}

export function buildCategoryPinSvgIcon(opts: {
  iconKey: string;
  fillColor: string;
  borderColor?: string;
  ringColor?: string | null;
  glyphColor?: string;
  isSelected?: boolean;
  isHovered?: boolean;
  alertDotColor?: string | null;
  proCueColor?: string | null;
}): EncodedSvgMarkerIcon {
  const isSelected = Boolean(opts.isSelected);
  const isHovered = Boolean(opts.isHovered);
  const diameter = isSelected ? 40 : isHovered ? 36 : 32;
  const pad = isSelected ? 6 : 4;
  const width = diameter + pad * 2;
  const height = diameter + pad * 2;
  const cx = width / 2;
  const cy = height / 2;
  const radius = diameter / 2;

  const fillColor = isSelected
    ? '#f59e0b'
    : isHovered
      ? '#0f172a'
      : opts.fillColor || '#2563eb';
  const borderColor = isSelected
    ? '#0f172a'
    : opts.borderColor || '#ffffff';
  const glyphColor = isSelected ? '#0f172a' : opts.glyphColor || '#ffffff';
  const ringColor = isSelected
    ? 'rgba(251,191,36,0.55)'
    : opts.ringColor || null;

  const cacheKey = `cat:${opts.iconKey}:${fillColor}:${borderColor}:${ringColor || ''}:${glyphColor}:${diameter}:${opts.alertDotColor || ''}:${opts.proCueColor || ''}`;
  const cached = SVG_ICON_CACHE.get(cacheKey);
  if (cached) return cached;

  const iconSize = isSelected ? 20 : 16;
  const ringMarkup = ringColor
    ? `<circle cx="${cx}" cy="${cy}" r="${radius + 2.5}" fill="none" stroke="${escapeXml(ringColor)}" stroke-width="2.5"/>`
    : '';
  const alertMarkup = opts.alertDotColor
    ? `<circle cx="${cx + radius - 2}" cy="${cy - radius + 2}" r="4.5" fill="${escapeXml(opts.alertDotColor)}" stroke="#ffffff" stroke-width="1.5"/>`
    : '';
  const proMarkup = opts.proCueColor
    ? `<circle cx="${cx + radius - 2}" cy="${cy + radius - 2}" r="4.5" fill="${escapeXml(opts.proCueColor)}" stroke="#ffffff" stroke-width="1.5"/>`
    : '';

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    ringMarkup,
    `<circle cx="${cx}" cy="${cy + 1}" r="${radius}" fill="rgba(15,23,42,0.22)"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${radius - 1}" fill="${escapeXml(fillColor)}" stroke="${escapeXml(borderColor)}" stroke-width="2.2"/>`,
    resolvePinGlyphMarkup(opts.iconKey, glyphColor, cx, cy, iconSize),
    alertMarkup,
    proMarkup,
    '</svg>',
  ].join('');

  return cacheSvgIcon(cacheKey, {
    url: toSvgDataUri(svg),
    width,
    height,
    anchorX: Math.round(cx),
    anchorY: Math.round(cy),
  });
}

export function buildPricePillSvgIcon(opts: {
  text: string;
  iconKey?: string | null;
  fillColor: string;
  textColor?: string;
  borderColor?: string;
  ringColor?: string | null;
  dotColor?: string | null;
  isSelected?: boolean;
  isHovered?: boolean;
  compact?: boolean;
}): EncodedSvgMarkerIcon {
  const label = (opts.text || '').trim() || 'Pin';
  const isSelected = Boolean(opts.isSelected);
  const isHovered = Boolean(opts.isHovered);
  const isCompact = Boolean(opts.compact) && !isSelected;
  const hasIcon = !isCompact && Boolean(opts.iconKey);
  const hasDot = !isCompact && Boolean(opts.dotColor);

  const fontSize = isCompact ? 10 : isSelected ? 11.5 : 10.5;
  const charWidth = isCompact ? 5.9 : isSelected ? 6.9 : 6.4;
  const textWidth = Math.max(isCompact ? 18 : 24, Math.ceil(label.length * charWidth));
  const pillHeight = isCompact ? 19 : isSelected ? 28 : 24;
  const padX = isCompact ? 6 : isSelected ? 11 : 9;
  const iconSpace = hasIcon ? 14 : 0;
  const dotSpace = hasDot ? 9 : 0;
  const pillWidth = Math.min(
    220,
    Math.max(isCompact ? 32 : 46, textWidth + padX * 2 + iconSpace + dotSpace)
  );
  const outerPad = isSelected ? 5 : isCompact ? 2 : 3;
  const width = pillWidth + outerPad * 2;
  const height = pillHeight + outerPad * 2;
  const rx = pillHeight / 2;

  const fillColor = opts.fillColor || '#6d28d9';
  const textColor = opts.textColor || '#ffffff';
  const borderColor = opts.borderColor || '#ffffff';
  const ringColor = isCompact ? null : opts.ringColor || null;

  const cacheKey = `pill:${label}:${hasIcon ? opts.iconKey || '' : ''}:${fillColor}:${textColor}:${borderColor}:${ringColor || ''}:${hasDot ? opts.dotColor || '' : ''}:${isSelected ? 1 : 0}:${isHovered ? 1 : 0}:${isCompact ? 1 : 0}`;
  const cached = SVG_ICON_CACHE.get(cacheKey);
  if (cached) return cached;

  const x0 = outerPad;
  const y0 = outerPad;
  const cy = height / 2;
  const contentStart = x0 + padX;
  const iconMarkup = hasIcon && opts.iconKey
    ? resolvePinGlyphMarkup(opts.iconKey, textColor, contentStart + 5, cy, 11)
    : '';
  const textCenterX =
    contentStart + iconSpace + (pillWidth - padX * 2 - iconSpace - dotSpace) / 2;
  const dotMarkup = hasDot && opts.dotColor
    ? `<circle cx="${x0 + pillWidth - padX - 2}" cy="${cy}" r="3" fill="${escapeXml(opts.dotColor)}"/>`
    : '';
  const ringMarkup = ringColor
    ? `<rect x="${x0 - 2}" y="${y0 - 2}" width="${pillWidth + 4}" height="${pillHeight + 4}" rx="${rx + 2}" fill="none" stroke="${escapeXml(ringColor)}" stroke-width="2.2"/>`
    : '';
  const strokeWidth = isCompact ? '1.4' : '2';
  const fontWeight = isCompact ? '700' : '800';

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    ringMarkup,
    `<rect x="${x0}" y="${y0 + 1}" width="${pillWidth}" height="${pillHeight}" rx="${rx}" fill="rgba(15,23,42,0.24)"/>`,
    `<rect x="${x0}" y="${y0}" width="${pillWidth}" height="${pillHeight}" rx="${rx}" fill="${escapeXml(fillColor)}" stroke="${escapeXml(borderColor)}" stroke-width="${strokeWidth}"/>`,
    iconMarkup,
    `<text x="${textCenterX.toFixed(1)}" y="${(cy + fontSize * 0.35).toFixed(1)}" text-anchor="middle" fill="${escapeXml(textColor)}" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="${fontSize}" font-weight="${fontWeight}">${escapeXml(label)}</text>`,
    dotMarkup,
    '</svg>',
  ].join('');

  return cacheSvgIcon(cacheKey, {
    url: toSvgDataUri(svg),
    width,
    height,
    anchorX: Math.round(width / 2),
    anchorY: Math.round(height / 2),
  });
}

export function buildClusterBadgeSvgIcon(opts: {
  count: number;
  isDark: boolean;
  surfaceColor?: string;
  accentColor?: string;
  textColor?: string;
}): EncodedSvgMarkerIcon {
  const label = opts.count > 999 ? '999+' : String(opts.count);
  const diameter = opts.count >= 100 ? 44 : opts.count >= 10 ? 40 : 36;
  const pad = 4;
  const width = diameter + pad * 2;
  const height = diameter + pad * 2;
  const cx = width / 2;
  const cy = height / 2;
  const r = diameter / 2;

  const surfaceColor = opts.surfaceColor || (opts.isDark ? '#111827' : '#ffffff');
  const accentColor = opts.accentColor || (opts.isDark ? '#2dd4bf' : '#0f766e');
  const textColor = opts.textColor || (opts.isDark ? '#f8fafc' : '#0f172a');

  const cacheKey = `cluster:${label}:${opts.isDark ? 1 : 0}:${surfaceColor}:${accentColor}:${textColor}`;
  const cached = SVG_ICON_CACHE.get(cacheKey);
  if (cached) return cached;

  const fontSize = label.length >= 3 ? 11.5 : 12.5;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<circle cx="${cx}" cy="${cy}" r="${r + 2}" fill="${escapeXml(accentColor)}" fill-opacity="0.22"/>`,
    `<circle cx="${cx}" cy="${cy + 1}" r="${r - 0.5}" fill="rgba(15,23,42,0.22)"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${r - 1}" fill="${escapeXml(surfaceColor)}" stroke="${escapeXml(accentColor)}" stroke-width="2.5"/>`,
    `<text x="${cx}" y="${(cy + fontSize * 0.36).toFixed(1)}" text-anchor="middle" fill="${escapeXml(textColor)}" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="${fontSize}" font-weight="800">${escapeXml(label)}</text>`,
    '</svg>',
  ].join('');

  return cacheSvgIcon(cacheKey, {
    url: toSvgDataUri(svg),
    width,
    height,
    anchorX: Math.round(cx),
    anchorY: Math.round(cy),
  });
}

export function buildUserLocationSvgIcon(): EncodedSvgMarkerIcon {
  const cacheKey = 'user-location-v1';
  const cached = SVG_ICON_CACHE.get(cacheKey);
  if (cached) return cached;

  const size = 40;
  const c = size / 2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<circle cx="${c}" cy="${c}" r="18" fill="#38bdf8" fill-opacity="0.22"/>`,
    `<circle cx="${c}" cy="${c}" r="12" fill="#0284c7" fill-opacity="0.28"/>`,
    `<circle cx="${c}" cy="${c}" r="7" fill="#0284c7" stroke="#ffffff" stroke-width="2.5"/>`,
    '</svg>',
  ].join('');

  return cacheSvgIcon(cacheKey, {
    url: toSvgDataUri(svg),
    width: size,
    height: size,
    anchorX: c,
    anchorY: c,
  });
}

export function buildRouteBadgeSvgIcon(opts: {
  badge: string;
  label: string;
  fillColor: string;
  isDragging?: boolean;
  isDimmed?: boolean;
}): EncodedSvgMarkerIcon {
  const shortLabel = (opts.label || '').trim().slice(0, 16) || opts.badge;
  const fullText = `${opts.badge} · ${shortLabel}`;
  const fontSize = 10.5;
  const pillWidth = Math.min(168, Math.max(58, Math.ceil(fullText.length * 6.2) + 18));
  const pillHeight = 24;
  const stemHeight = 10;
  const pad = 4;
  const width = pillWidth + pad * 2;
  const height = pillHeight + stemHeight + pad * 2 + 4;
  const cx = width / 2;
  const anchorY = height - pad - 2;
  const opacity = opts.isDimmed ? 0.65 : 1;

  const cacheKey = `route:${fullText}:${opts.fillColor}:${opts.isDragging ? 1 : 0}:${opts.isDimmed ? 1 : 0}`;
  const cached = SVG_ICON_CACHE.get(cacheKey);
  if (cached) return cached;

  const ringMarkup = opts.isDragging
    ? `<rect x="${pad - 2}" y="${pad - 2}" width="${pillWidth + 4}" height="${pillHeight + 4}" rx="14" fill="none" stroke="rgba(251,191,36,0.75)" stroke-width="2.5"/>`
    : '';

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" opacity="${opacity}">`,
    ringMarkup,
    `<line x1="${cx}" y1="${pad + pillHeight}" x2="${cx}" y2="${anchorY}" stroke="${escapeXml(opts.fillColor)}" stroke-width="2.2"/>`,
    `<circle cx="${cx}" cy="${anchorY}" r="4" fill="${escapeXml(opts.fillColor)}" stroke="#ffffff" stroke-width="1.6"/>`,
    `<rect x="${pad}" y="${pad + 1}" width="${pillWidth}" height="${pillHeight}" rx="12" fill="rgba(15,23,42,0.22)"/>`,
    `<rect x="${pad}" y="${pad}" width="${pillWidth}" height="${pillHeight}" rx="12" fill="${escapeXml(opts.fillColor)}" stroke="#ffffff" stroke-width="2"/>`,
    `<text x="${cx}" y="${(pad + pillHeight / 2 + fontSize * 0.35).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="${fontSize}" font-weight="800">${escapeXml(fullText)}</text>`,
    '</svg>',
  ].join('');

  return cacheSvgIcon(cacheKey, {
    url: toSvgDataUri(svg),
    width,
    height,
    anchorX: Math.round(cx),
    anchorY: Math.round(anchorY),
  });
}

