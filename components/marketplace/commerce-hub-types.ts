'use client';

import type {
  CommercePaymentPolicy,
  ListingRestaurantProfile,
  ListingShopProfile,
  MenuAddonOption,
  MenuDietType,
  MenuMealSlot,
  MenuVariantOption,
  RestaurantMenuItem,
} from '@/lib/commerce/types';
import type { ListingPublicCapabilities } from '@/lib/subscriptions/public-capabilities';
import {
  buildContextualWhatsAppMessage,
  buildWhatsAppUrl,
  normalizeWhatsAppPhone,
} from '@/lib/utils/whatsapp';

export type CommerceHubTab = 'marketplace' | 'menus' | 'print';
export type MarketplaceSourceFilter = 'all' | 'shops' | 'sellers';
export type MarketplaceBrowseMode = 'items' | 'shops';
export type MarketplaceSortOption = 'newest' | 'price_asc' | 'price_desc' | 'nearest';
export type MenuFulfillmentFilter = 'all' | 'delivery' | 'takeaway' | 'dine_in';
export type MenuCravingFilter =
  | 'all'
  | 'momos'
  | 'local_thali'
  | 'cafe_tea'
  | 'bakery'
  | 'noodles_rice'
  | 'snacks';
export type PrintCapabilityChipKey =
  | 'all'
  | 'bw_pdf'
  | 'color'
  | 'binding_lamination'
  | 'custom_design'
  | 'open_now';

export interface UserGeoCoords {
  lat: number;
  lng: number;
}

export interface CommerceProductItem {
  id: string;
  title: string;
  description: string;
  price: number;
  unit: string;
  category: string;
  categoryId: string | null;
  customTags: string[];
  hubId: string | null;
  inStock: boolean;
  stockQuantity: number | null;
  thumbnailUrl: string;
  galleryUrls: string[];
  listingId: string | null;
  isIndividualSeller: boolean;
  conditionLabel: string | null;
  shopName: string;
  shopLogoUrl?: string | null;
  shopLocality: string;
  shopPhone: string;
  shopLat: number | null;
  shopLng: number | null;
  shopVerified: boolean;
  shopOpen: boolean;
  canOrderOnline: boolean;
  canDispatchPnd: boolean;
  createdAt: string | null;
  paymentRefundPolicy?: string | null;
  useCustomRefundPolicy?: boolean | null;
}

export interface CommerceShopGroup {
  listingId: string;
  title: string;
  locality: string;
  logoUrl?: string | null;
  coverImage: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  isVerified: boolean;
  isTemporarilyClosed: boolean;
  closedLabel: string | null;
  isBusyPaused: boolean;
  isOpen: boolean;
  canOrderOnline: boolean;
  canDispatchPnd: boolean;
  prepTimeMins: number;
  minOrderInr: number;
  profile: ListingShopProfile | null;
  capabilities: ListingPublicCapabilities;
  refundPolicy: string | null;
  items: CommerceProductItem[];
}

export interface CommerceKitchenCard {
  listingId: string;
  title: string;
  locality: string;
  coverImage: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  reviewCount: number;
  isVerified: boolean;
  isTemporarilyClosed: boolean;
  closedLabel: string | null;
  isKitchenOpen: boolean;
  isKitchenPaused: boolean;
  canOrderOnline: boolean;
  canDispatchPnd: boolean;
  canBookTable: boolean;
  allowTakeaway: boolean;
  allowDineIn: boolean;
  profile: ListingRestaurantProfile;
  capabilities: ListingPublicCapabilities;
  refundPolicy: string | null;
  cuisines: string[];
  avgCostForTwo: number;
  prepTimeMins: number;
  isPureVeg: boolean;
  menuItems: RestaurantMenuItem[];
  popularDishes: RestaurantMenuItem[];
}

export interface CommercePrintProvider {
  listingId: string;
  title: string;
  locality: string;
  coverImage: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  isFirstParty: boolean;
  isVerified: boolean;
  isTemporarilyClosed: boolean;
  closedLabel: string | null;
  isAccepting: boolean;
  isBusy: boolean;
  isOpenNow: boolean;
  canOrderOnlinePrint: boolean;
  supportsPickNDrop: boolean;
  turnaroundLabel: string | null;
  bwRateInr: number | null;
  colorRateInr: number | null;
  capabilityChips: string[];
  hasBw: boolean;
  hasColor: boolean;
  hasDuplex: boolean;
  hasBindingLamination: boolean;
  hasCustomDesign: boolean;
  hasAutoPurge: boolean;
  hubId: string | null;
}

export interface RestaurantCartDishLine {
  lineKey: string;
  menuItem: RestaurantMenuItem;
  variantKey: string | null;
  variantLabel: string | null;
  addonKeys: string[];
  addonLabels: string[];
  unitPriceInr: number;
  qty: number;
}

export interface ShopCartProductLine {
  product: CommerceProductItem;
  qty: number;
}

export interface ActiveCommerceCart {
  kind: 'shop' | 'restaurant';
  listingId: string;
  listingTitle: string;
  listingLocality: string;
  listingLat: number | null;
  listingLng: number | null;
  shopLines: ShopCartProductLine[];
  restaurantLines: RestaurantCartDishLine[];
  shopProfile: ListingShopProfile | null;
  restaurantProfile: ListingRestaurantProfile | null;
  capabilities: ListingPublicCapabilities | null;
  refundPolicy: string | null;
}

export const MENU_CRAVING_CHIPS: Array<{
  key: MenuCravingFilter;
  label: string;
}> = [
  { key: 'all', label: 'All Cravings' },
  { key: 'momos', label: 'Momos' },
  { key: 'local_thali', label: 'Local / Thali' },
  { key: 'cafe_tea', label: 'Café & Tea' },
  { key: 'bakery', label: 'Bakery' },
  { key: 'noodles_rice', label: 'Noodles & Rice' },
  { key: 'snacks', label: 'Snacks' },
];

export const PRINT_CAPABILITY_CHIPS: Array<{
  key: PrintCapabilityChipKey;
  label: string;
}> = [
  { key: 'all', label: 'All' },
  { key: 'bw_pdf', label: 'B&W PDF' },
  { key: 'color', label: 'Color' },
  { key: 'binding_lamination', label: 'Binding / Lamination' },
  { key: 'custom_design', label: 'Custom Design' },
  { key: 'open_now', label: 'Open Now' },
];

export function isRealHubUuid(id: string | null | undefined): id is string {
  if (!id || typeof id !== 'string') return false;
  if (id.startsWith('fallback-')) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id.trim()
  );
}

export function parseTabFromSearchParam(raw: string | null | undefined): CommerceHubTab {
  const t = (raw || '').trim().toLowerCase();
  if (t === 'menus' || t === 'food' || t === 'restaurants') return 'menus';
  if (t === 'print' || t === 'printing') return 'print';
  if (t === 'shop' || t === 'marketplace' || t === 'shops' || t === 'products') {
    return 'marketplace';
  }
  return 'marketplace';
}

export function formatInr(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function computeDistanceMeters(
  origin: UserGeoCoords | null,
  targetLat: number | null | undefined,
  targetLng: number | null | undefined
): number | null {
  if (
    !origin ||
    typeof targetLat !== 'number' ||
    typeof targetLng !== 'number' ||
    !Number.isFinite(targetLat) ||
    !Number.isFinite(targetLng) ||
    (targetLat === 0 && targetLng === 0)
  ) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(targetLat - origin.lat);
  const dLng = toRad(targetLng - origin.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(origin.lat)) *
      Math.cos(toRad(targetLat)) *
      Math.sin(dLng / 2) ** 2;
  const meters = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number.isFinite(meters) ? Math.round(meters) : null;
}

export function formatDistanceLabel(meters: number | null): string | null {
  if (meters === null || !Number.isFinite(meters) || meters < 0) return null;
  if (meters < 1000) {
    return `${Math.max(50, Math.round(meters / 10) * 10)} m`;
  }
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

export function normalizeClientPaymentPolicy(
  raw: unknown,
  defaultDirectMax = 500
): CommercePaymentPolicy {
  const src = asObj(raw);
  const directMax = Number(src.direct_pay_max_inr);
  return {
    allow_direct_pay: src.allow_direct_pay !== false,
    direct_pay_max_inr:
      Number.isFinite(directMax) && directMax >= 0 ? directMax : defaultDirectMax,
    allow_escrow: src.allow_escrow !== false,
    shop_upi_id:
      typeof src.shop_upi_id === 'string' && src.shop_upi_id.trim()
        ? src.shop_upi_id.trim()
        : null,
    shop_upi_name:
      typeof src.shop_upi_name === 'string' && src.shop_upi_name.trim()
        ? src.shop_upi_name.trim()
        : null,
    shop_upi_verified: Boolean(src.shop_upi_verified),
  };
}

export function normalizeClientShopProfile(
  row: Record<string, unknown>
): ListingShopProfile {
  return {
    listing_id: String(row.listing_id || ''),
    hub_id: String(row.hub_id || ''),
    is_accepting_orders: row.is_accepting_orders !== false,
    busy_until: typeof row.busy_until === 'string' ? row.busy_until : null,
    allow_counter_pickup: row.allow_counter_pickup !== false,
    allow_pick_n_drop: row.allow_pick_n_drop !== false,
    min_order_inr: Math.max(0, Number(row.min_order_inr || 0)),
    packaging_fee_inr: Math.max(0, Number(row.packaging_fee_inr || 0)),
    prep_time_mins: Math.max(5, Number(row.prep_time_mins || 15)),
    payment_policy: normalizeClientPaymentPolicy(row.payment_policy, 500),
    store_verified: Boolean(row.store_verified),
    pickup_instructions:
      typeof row.pickup_instructions === 'string' ? row.pickup_instructions : null,
  };
}

export function normalizeClientRestaurantProfile(
  row: Record<string, unknown>
): ListingRestaurantProfile {
  const cuisines = Array.isArray(row.cuisines)
    ? row.cuisines.map((c) => String(c || '').trim()).filter(Boolean)
    : [];
  return {
    listing_id: String(row.listing_id || ''),
    hub_id: String(row.hub_id || ''),
    cuisines,
    avg_cost_for_two_inr: Math.max(0, Number(row.avg_cost_for_two_inr || 0)),
    is_pure_veg: Boolean(row.is_pure_veg),
    is_kitchen_open: row.is_kitchen_open !== false,
    kitchen_paused_until:
      typeof row.kitchen_paused_until === 'string'
        ? row.kitchen_paused_until
        : null,
    prep_time_mins: Math.max(5, Number(row.prep_time_mins || 20)),
    allow_takeaway: row.allow_takeaway !== false,
    allow_pick_n_drop: row.allow_pick_n_drop !== false,
    allow_table_booking: Boolean(row.allow_table_booking),
    max_table_party_size: Math.max(2, Number(row.max_table_party_size || 8)),
    packaging_fee_inr: Math.max(0, Number(row.packaging_fee_inr || 0)),
    min_order_inr: Math.max(0, Number(row.min_order_inr || 0)),
    fssai_license_no:
      typeof row.fssai_license_no === 'string' ? row.fssai_license_no : null,
    fssai_verified: Boolean(row.fssai_verified),
    payment_policy: normalizeClientPaymentPolicy(row.payment_policy, 400),
    pickup_instructions:
      typeof row.pickup_instructions === 'string' ? row.pickup_instructions : null,
  };
}

export function normalizeClientMenuItem(
  row: Record<string, unknown>,
  resolveImageUrl: (raw: string) => string
): RestaurantMenuItem {
  const rawDiet = String(row.diet_type || 'veg').toLowerCase();
  const dietType: MenuDietType =
    rawDiet === 'non_veg' ? 'non_veg' : rawDiet === 'egg' ? 'egg' : 'veg';

  const rawSlot = String(row.meal_slot || 'all_day').toLowerCase();
  const mealSlot: MenuMealSlot =
    rawSlot === 'breakfast' || rawSlot === 'lunch' || rawSlot === 'dinner'
      ? rawSlot
      : 'all_day';

  const variants: MenuVariantOption[] = Array.isArray(row.variants)
    ? row.variants
        .map((v, idx) => {
          const obj = asObj(v);
          const label = String(obj.label || obj.name || '').trim();
          const price = Number(obj.price_inr ?? obj.price ?? 0);
          if (!label || !Number.isFinite(price)) return null;
          return {
            key: String(obj.key || `var_${idx}`),
            label,
            price_inr: Math.max(0, price),
          };
        })
        .filter((v): v is MenuVariantOption => Boolean(v))
    : [];

  const addons: MenuAddonOption[] = Array.isArray(row.addons)
    ? row.addons
        .map((a, idx) => {
          const obj = asObj(a);
          const label = String(obj.label || obj.name || '').trim();
          const price = Number(obj.price_inr ?? obj.price ?? 0);
          if (!label || !Number.isFinite(price)) return null;
          return {
            key: String(obj.key || `addon_${idx}`),
            label,
            price_inr: Math.max(0, price),
          };
        })
        .filter((a): a is MenuAddonOption => Boolean(a))
    : [];

  const rawImg = typeof row.image_url === 'string' ? row.image_url.trim() : '';

  return {
    id: String(row.id || ''),
    listing_id: String(row.listing_id || ''),
    hub_id: String(row.hub_id || ''),
    category_name: String(row.category_name || 'Mains').trim() || 'Mains',
    name: String(row.name || 'Dish').trim(),
    description:
      typeof row.description === 'string' && row.description.trim()
        ? row.description.trim()
        : null,
    diet_type: dietType,
    base_price_inr: Math.max(0, Number(row.base_price_inr ?? 0)),
    variants,
    addons,
    meal_slot: mealSlot,
    is_bestseller: Boolean(row.is_bestseller),
    is_spicy: Boolean(row.is_spicy),
    in_stock: row.in_stock !== false,
    image_url: rawImg ? resolveImageUrl(rawImg) : null,
    youtube_url: typeof row.youtube_url === 'string' ? row.youtube_url : null,
    sort_order: Number(row.sort_order ?? 0) || 0,
    payment_refund_policy:
      typeof row.payment_refund_policy === 'string'
        ? row.payment_refund_policy
        : null,
    use_custom_refund_policy: Boolean(row.use_custom_refund_policy),
  };
}

export function matchesCravingFilter(
  kitchen: CommerceKitchenCard,
  craving: MenuCravingFilter
): boolean {
  if (craving === 'all') return true;
  const hay = [
    kitchen.title,
    ...kitchen.cuisines,
    ...kitchen.menuItems.map((m) => `${m.category_name} ${m.name}`),
  ]
    .join(' ')
    .toLowerCase();

  switch (craving) {
    case 'momos':
      return /\b(momo|momos|dumpling|dumplings|dimsum|wonton|gyoza|steamed)\b/.test(
        hay
      );
    case 'local_thali':
      return /\b(thali|local|tribal|manipuri|mizo|naga|smoked|pork|beef|fermented|bamboo|ethnic|home\s*style|traditional|meal)\b/.test(
        hay
      );
    case 'cafe_tea':
      return /\b(cafe|café|coffee|tea|chai|latte|espresso|matcha|boba|shake|smoothie|cold\s*brew|beverage)\b/.test(
        hay
      );
    case 'bakery':
      return /\b(bakery|cake|pastry|brownie|cookie|bread|croissant|muffin|donut|doughnut|cupcake|dessert|bun)\b/.test(
        hay
      );
    case 'noodles_rice':
      return /\b(noodle|noodles|chowmein|thukpa|ramen|fried\s*rice|biryani|pulao|rice|bowl|schezwan|hakka)\b/.test(
        hay
      );
    case 'snacks':
      return /\b(snack|snacks|burger|sandwich|fries|roll|rolls|wrap|samosa|pakora|wings|crispy|starter|fast\s*food|pizza|toast)\b/.test(
        hay
      );
    default:
      return true;
  }
}

export function buildProductWhatsAppHref(
  product: CommerceProductItem,
  template?: string | null,
  isHydrated = false
): string | null {
  const digits = normalizeWhatsAppPhone(product.shopPhone);
  if (!digits) return null;
  const trimmedTemplate = (template || '').trim();
  const formattedPrice = `${formatInr(product.price)}/${product.unit}`;
  const message = trimmedTemplate
    ? trimmedTemplate
        .replace(/\{\{\s*title\s*\}\}/gi, product.title)
        .replace(/\{\{\s*shop\s*\}\}/gi, product.shopName)
        .replace(/\{\{\s*price\s*\}\}/gi, formattedPrice)
    : buildContextualWhatsAppMessage({
        type: 'listing_enquiry',
        listingTitle: product.shopName,
        locality: product.shopLocality,
        url:
          isHydrated && typeof window !== 'undefined' && product.listingId
            ? `${window.location.origin}/listing/${encodeURIComponent(product.listingId)}`
            : null,
        customNote: `Saw "${product.title}" (${formattedPrice}) on DD oodle Marketplace. Is it currently available?`,
      });
  return buildWhatsAppUrl(digits, message);
}

export function buildProductPickNDropHref(
  product: CommerceProductItem,
  hubSlug?: string | null
): string {
  const params = new URLSearchParams();
  if (hubSlug) params.set('hub', hubSlug);
  params.set('mode', 'pick_n_drop');
  params.set('serviceType', 'parcel');
  if (product.listingId) params.set('pickupListingId', product.listingId);
  params.set('itemId', product.id);
  params.set('itemTitle', product.title);
  if (
    typeof product.shopLat === 'number' &&
    typeof product.shopLng === 'number' &&
    Number.isFinite(product.shopLat) &&
    Number.isFinite(product.shopLng)
  ) {
    params.set('pickupLat', String(product.shopLat));
    params.set('pickupLng', String(product.shopLng));
  }
  params.set('pickupLabel', `${product.shopName} — ${product.title}`);
  return `/explore?${params.toString()}`;
}

export function getCartTotals(cart: ActiveCommerceCart | null): {
  itemCount: number;
  subtotalInr: number;
} {
  if (!cart) return { itemCount: 0, subtotalInr: 0 };
  if (cart.kind === 'shop') {
    let itemCount = 0;
    let subtotalInr = 0;
    for (const line of cart.shopLines) {
      itemCount += line.qty;
      subtotalInr += line.product.price * line.qty;
    }
    return { itemCount, subtotalInr };
  }
  let itemCount = 0;
  let subtotalInr = 0;
  for (const line of cart.restaurantLines) {
    itemCount += line.qty;
    subtotalInr += line.unitPriceInr * line.qty;
  }
  return { itemCount, subtotalInr };
}
