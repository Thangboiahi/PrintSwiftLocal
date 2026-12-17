export interface PhotoPolicyInput {
  isIndividualSeller?: boolean;
  category?: string | null;
  shopCategoryTag?: string | null;
}

export interface ProductPhotoPolicyInfo {
  required: boolean;
  badgeLabel: string;
  helperText: string;
}

const VISUAL_REQUIRED_PATTERN =
  /\b(apparel|clothing|clothes|fashion|wear|garment|dress|shirt|jeans|jacket|footwear|shoe|shoes|sneaker|sandal|boot|bag|bags|handbag|backpack|accessor(?:y|ies)|jewel(?:lery|ry)|watch|watches|furniture|sofa|chair|table|bed|home\s*decor|decor|furnishing|electronic(?:s)?|gadget|gadgets|mobile|mobiles|phone|laptop|computer|tablet|camera|audio|headphone|appliance|handmade|craft|crafts|handloom|artisan|shawl|traditional|gift|vehicle|vehicles|bike|scooter|car|auto|spare|part|parts|tyre|tire|helmet|toy|toys|sport|sports)\b/i;

const EVERYDAY_OPTIONAL_PATTERN =
  /\b(grocer(?:y|ies)|staple|staples|rice|dal|flour|oil|spice|fmcg|packaged|pantry|supermarket|provision|kirana|general\s*store|dairy|milk|bakery|beverage|drink|snack|pharmacy|chemist|medicine|medicines|medical|pharma|health|wellness|clinic|stationery|stationaries|book|books|notebook|pen|office\s*suppl|hardware|electrical|plumbing|paint|cement|tool|tools|bulb|wire|switch|household|cleaning|detergent|personal\s*care|toiletries|pet\s*food)\b/i;

/**
 * Category-gated photo policy shared across Marketplace product posting flows.
 * - Mandatory (>= 1 photo) for ALL Individual / P2P Seller posts and visual categories.
 * - Optional (0 photos allowed) for Verified Local Shop everyday commodities.
 */
export function isProductPhotoRequired({
  isIndividualSeller,
  category,
  shopCategoryTag,
}: PhotoPolicyInput): boolean {
  if (Boolean(isIndividualSeller)) {
    return true;
  }

  const normalizedCategory = (category || '').trim().toLowerCase();
  const normalizedShopTag = (shopCategoryTag || '').trim().toLowerCase();
  const combined = `${normalizedCategory} ${normalizedShopTag}`.trim();

  if (!combined) {
    return false;
  }

  if (VISUAL_REQUIRED_PATTERN.test(normalizedCategory)) {
    return true;
  }

  if (EVERYDAY_OPTIONAL_PATTERN.test(normalizedCategory)) {
    return false;
  }

  if (VISUAL_REQUIRED_PATTERN.test(combined)) {
    return true;
  }

  if (EVERYDAY_OPTIONAL_PATTERN.test(combined)) {
    return false;
  }

  return false;
}

export function getProductPhotoPolicyInfo(
  input: PhotoPolicyInput
): ProductPhotoPolicyInfo {
  const required = isProductPhotoRequired(input);
  if (required) {
    return {
      required: true,
      badgeLabel: 'Photo Required',
      helperText: Boolean(input.isIndividualSeller)
        ? 'Photo required for individual seller listings.'
        : 'Photo required for this category.',
    };
  }

  return {
    required: false,
    badgeLabel: 'Photo Optional',
    helperText:
      'Optional for everyday items — displays compactly with your shop logo.',
  };
}

export const MARKETPLACE_PRODUCT_CATEGORY_OPTIONS: Array<{
  value: string;
  label: string;
  group: 'everyday' | 'visual';
}> = [
  { value: 'Groceries & Staples', label: 'Groceries & Staples', group: 'everyday' },
  { value: 'FMCG & Packaged Foods', label: 'FMCG & Packaged Foods', group: 'everyday' },
  { value: 'Pharmacy & Medicines', label: 'Pharmacy & Medicines', group: 'everyday' },
  { value: 'Stationery & Books', label: 'Stationery & Books', group: 'everyday' },
  { value: 'Hardware & Electrical', label: 'Hardware & Electrical', group: 'everyday' },
  { value: 'Apparel & Clothing', label: 'Apparel & Clothing', group: 'visual' },
  { value: 'Footwear', label: 'Footwear', group: 'visual' },
  { value: 'Bags & Accessories', label: 'Bags & Accessories', group: 'visual' },
  { value: 'Furniture & Home Decor', label: 'Furniture & Home Decor', group: 'visual' },
  { value: 'Electronics & Gadgets', label: 'Electronics & Gadgets', group: 'visual' },
  { value: 'Handmade & Crafts', label: 'Handmade & Crafts', group: 'visual' },
  { value: 'Vehicles & Parts', label: 'Vehicles & Parts', group: 'visual' },
  { value: 'General', label: 'Other / General', group: 'everyday' },
];

export const MARKETPLACE_PRODUCT_UNIT_OPTIONS: Array<{
  value: string;
  label: string;
}> = [
  { value: 'pc', label: 'Per piece (/pc)' },
  { value: 'kg', label: 'Per kilogram (/kg)' },
  { value: '500g', label: 'Per 500g (/500g)' },
  { value: 'pack', label: 'Per pack (/pack)' },
  { value: 'box', label: 'Per box (/box)' },
  { value: 'ltr', label: 'Per litre (/ltr)' },
  { value: 'set', label: 'Per set (/set)' },
  { value: 'pair', label: 'Per pair (/pair)' },
  { value: 'dozen', label: 'Per dozen (/dozen)' },
  { value: 'strip', label: 'Per strip (/strip)' },
];

export const P2P_CONDITION_OPTIONS: Array<{
  value: string;
  label: string;
}> = [
  { value: 'Brand New', label: 'Brand New' },
  { value: 'Like New', label: 'Like New' },
  { value: 'Gently Used', label: 'Gently Used' },
  { value: 'Used — Good', label: 'Used — Good' },
  { value: 'Handmade / Local', label: 'Handmade / Local' },
];
