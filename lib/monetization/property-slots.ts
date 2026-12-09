'use client';

/**
 * v40-N1 Slot-First Pay-Per Property Unlock — client helpers.
 *
 * A "Property Pass" is a `pay_per_orders` row bought BEFORE the property exists
 * (`target_id IS NULL`). Lifecycle: `pending_payment` → (admin verifies UPI) →
 * `available` → (owner publishes a property with it) → `consumed`.
 *
 * Server truth lives in:
 *  - `public.get_owner_property_slot_summary()`
 *  - `public.submit_property_slot_pass(...)`
 *  - `public.consume_property_slot_pass(pass_id, listing_id)`
 * Every helper degrades gracefully (direct RLS reads) if those RPCs are not deployed yet.
 */

import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  DEFAULT_PAY_PER_INCLUDED_FEATURES,
  normalizePayPerIncludedFeatures,
  type PayPerAreaUnit,
  type PayPerIncludedFeatures,
  type PayPerModuleKey,
} from '@/lib/monetization/pay-per';

export type PropertyPassModuleKey = Extract<PayPerModuleKey, 'real_estate_sale' | 'real_estate_rent'>;
export type PropertyPassDealType = 'sale' | 'rent';
export type PropertyPassStatus = 'pending_payment' | 'available' | 'consumed' | 'void';

export interface PropertyPassLimits {
  deal_type: PropertyPassDealType;
  duration_days: number;
  max_price_inr: number | null;
  price_band_label: string | null;
  max_area_sqft: number | null;
  area_band_label: string | null;
  included_features: PayPerIncludedFeatures;
}

export interface PropertyPass {
  id: string;
  module_key: PropertyPassModuleKey;
  duration_days: number;
  amount_inr: number;
  payment_method: 'upi' | 'manual';
  upi_utr_ref: string | null;
  status: string;
  pass_status: PropertyPassStatus;
  limits: PropertyPassLimits;
  created_at: string;
}

export interface PropertySlotSummary {
  isUnlimited: boolean;
  planMax: number | null;
  planUsed: number;
  /** `null` = unlimited */
  planRemaining: number | null;
  availablePasses: PropertyPass[];
  pendingPasses: PropertyPass[];
}

export const EMPTY_PROPERTY_SLOT_SUMMARY: PropertySlotSummary = {
  isUnlimited: false,
  planMax: 0,
  planUsed: 0,
  planRemaining: 0,
  availablePasses: [],
  pendingPasses: [],
};

function toFiniteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizePassModule(value: unknown): PropertyPassModuleKey {
  return value === 'real_estate_sale' ? 'real_estate_sale' : 'real_estate_rent';
}

export function normalizePropertyPassLimits(
  raw: unknown,
  moduleKey: PropertyPassModuleKey,
  fallbackDays: number
): PropertyPassLimits {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const dealType: PropertyPassDealType =
    obj.deal_type === 'sale' || obj.deal_type === 'rent'
      ? obj.deal_type
      : moduleKey === 'real_estate_sale'
        ? 'sale'
        : 'rent';
  return {
    deal_type: dealType,
    duration_days: Math.max(1, Math.round(toFiniteOrNull(obj.duration_days) ?? fallbackDays ?? 30)),
    max_price_inr: toFiniteOrNull(obj.max_price_inr),
    price_band_label: typeof obj.price_band_label === 'string' ? obj.price_band_label : null,
    max_area_sqft: toFiniteOrNull(obj.max_area_sqft),
    area_band_label: typeof obj.area_band_label === 'string' ? obj.area_band_label : null,
    included_features: obj.included_features
      ? normalizePayPerIncludedFeatures(obj.included_features, moduleKey)
      : { ...DEFAULT_PAY_PER_INCLUDED_FEATURES[moduleKey] },
  };
}

export function normalizePropertyPass(raw: Record<string, unknown>): PropertyPass {
  const moduleKey = normalizePassModule(raw.module_key);
  const days = Math.max(1, Math.round(Number(raw.duration_days) || 30));
  const passStatus = String(raw.pass_status || 'pending_payment') as PropertyPassStatus;
  return {
    id: String(raw.id),
    module_key: moduleKey,
    duration_days: days,
    amount_inr: Number(raw.amount_inr) || 0,
    payment_method: raw.payment_method === 'manual' ? 'manual' : 'upi',
    upi_utr_ref: typeof raw.upi_utr_ref === 'string' ? raw.upi_utr_ref : null,
    status: String(raw.status || 'pending_verification'),
    pass_status: passStatus,
    limits: normalizePropertyPassLimits(raw.pass_limits_snapshot, moduleKey, days),
    created_at: String(raw.created_at || new Date().toISOString()),
  };
}

function sortOldestFirst(passes: PropertyPass[]): PropertyPass[] {
  return [...passes].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Plan slots + unbound Property Passes for the signed-in owner. */
export async function fetchPropertySlotSummary(
  ownerId: string | null | undefined
): Promise<PropertySlotSummary> {
  if (!ownerId || !isSupabaseConfigured()) return EMPTY_PROPERTY_SLOT_SUMMARY;

  try {
    const { data, error } = await supabase.rpc('get_owner_property_slot_summary');
    if (!error && data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      const isUnlimited = obj.is_unlimited === true;
      const mapList = (list: unknown) =>
        Array.isArray(list)
          ? sortOldestFirst(list.map((row) => normalizePropertyPass(row as Record<string, unknown>)))
          : [];
      return {
        isUnlimited,
        planMax: isUnlimited ? null : Math.max(0, Number(obj.plan_max) || 0),
        planUsed: Math.max(0, Number(obj.plan_used) || 0),
        planRemaining: isUnlimited ? null : Math.max(0, Number(obj.plan_remaining) || 0),
        availablePasses: mapList(obj.available_passes),
        pendingPasses: mapList(obj.pending_passes),
      };
    }
  } catch {
    // fall through to direct reads
  }

  // Fallback (RPC not deployed yet): read the owner's own unbound passes via RLS.
  try {
    const { data } = await supabase
      .from('pay_per_orders')
      .select('*')
      .eq('user_id', ownerId)
      .like('module_key', 'real_estate%')
      .is('target_id', null)
      .order('created_at', { ascending: true });

    const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    const passes = rows.map(normalizePropertyPass);
    return {
      ...EMPTY_PROPERTY_SLOT_SUMMARY,
      availablePasses: passes.filter((p) => p.pass_status === 'available' && p.status === 'paid'),
      pendingPasses: passes.filter((p) => p.pass_status === 'pending_payment' && p.status === 'pending_verification'),
    };
  } catch {
    return EMPTY_PROPERTY_SLOT_SUMMARY;
  }
}

export interface SubmitPropertyPassParams {
  moduleKey: PropertyPassModuleKey;
  durationDays: number;
  paymentMethod: 'upi' | 'manual';
  upiUtrRef: string | null;
  propertyPriceInr: number;
  areaValue: number;
  areaUnit: PayPerAreaUnit;
  addonIds: string[];
}

export interface SubmitPropertyPassResult {
  orderId: string;
  status: string;
  passStatus: PropertyPassStatus;
  amountInr: number;
  pass: PropertyPass;
}

/** Buy an unbound Property Pass (no property needed yet). */
export async function submitPropertySlotPass(
  params: SubmitPropertyPassParams
): Promise<SubmitPropertyPassResult> {
  const { data, error } = await supabase.rpc('submit_property_slot_pass', {
    p_module_key: params.moduleKey,
    p_duration_days: params.durationDays,
    p_payment_method: params.paymentMethod,
    p_upi_utr_ref: params.paymentMethod === 'upi' ? params.upiUtrRef : null,
    p_property_price_inr: params.propertyPriceInr,
    p_area_value: params.areaValue,
    p_area_unit: params.areaUnit,
    p_addon_ids: params.addonIds,
  });

  if (error) {
    throw new Error(error.message || 'We could not record your property pass payment. Please try again.');
  }

  const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const orderId = String(obj.order_id || '');
  const passStatus = String(obj.pass_status || 'pending_payment') as PropertyPassStatus;
  const amountInr = Number(obj.amount_inr) || 0;
  const days = Math.max(1, Number(obj.duration_days) || params.durationDays);

  return {
    orderId,
    status: String(obj.status || 'pending_verification'),
    passStatus,
    amountInr,
    pass: {
      id: orderId,
      module_key: params.moduleKey,
      duration_days: days,
      amount_inr: amountInr,
      payment_method: params.paymentMethod,
      upi_utr_ref: params.paymentMethod === 'upi' ? params.upiUtrRef : null,
      status: String(obj.status || 'pending_verification'),
      pass_status: passStatus,
      limits: normalizePropertyPassLimits(obj.pass_limits_snapshot, params.moduleKey, days),
      created_at: new Date().toISOString(),
    },
  };
}

export interface ConsumePropertyPassResult {
  status: string;
  paidUntil: string | null;
}

/** Atomically binds an available pass to a saved property and starts its paid period. */
export async function consumePropertySlotPass(
  passId: string,
  listingId: string
): Promise<ConsumePropertyPassResult> {
  const { data, error } = await supabase.rpc('consume_property_slot_pass', {
    p_pass_id: passId,
    p_listing_id: listingId,
  });
  if (error) {
    throw new Error(error.message || 'We could not apply your property pass. Please try again.');
  }
  const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    status: String(obj.status || 'pending_verification'),
    paidUntil: typeof obj.paid_until === 'string' ? obj.paid_until : null,
  };
}

const INR_COMPACT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export function formatPassPriceCeiling(limits: PropertyPassLimits): string {
  if (limits.max_price_inr === null) return limits.price_band_label || 'Any price';
  return `₹${INR_COMPACT.format(limits.max_price_inr)}`;
}

export function formatPassAreaCeiling(limits: PropertyPassLimits): string {
  if (limits.max_area_sqft === null) return limits.area_band_label || 'Any area';
  return `${INR_COMPACT.format(limits.max_area_sqft)} sq.ft`;
}

export function passMaxPhotos(limits: PropertyPassLimits): number | null {
  return limits.included_features.max_photos;
}

export function passMax360(limits: PropertyPassLimits): number {
  const f = limits.included_features;
  if (!f.allow_panorama_360) return 0;
  return f.max_panorama_360 === null || f.max_panorama_360 === undefined ? 99 : f.max_panorama_360;
}

export const PROPERTY_PASS_DEAL_LABELS: Record<PropertyPassDealType, string> = {
  sale: 'For Sale',
  rent: 'For Rent / Lease / PG',
};

/** "Unlocked Pay-Per Slot · For Sale · Up to ₹50,00,000 · Up to 2,400 sq.ft · 30d · Max 10 Photos" */
export function describePropertyPassStrip(pass: PropertyPass): string {
  const l = pass.limits;
  const photos = passMaxPhotos(l);
  return [
    'Unlocked Pay-Per Slot',
    PROPERTY_PASS_DEAL_LABELS[l.deal_type],
    `Up to ${formatPassPriceCeiling(l)}`,
    `Up to ${formatPassAreaCeiling(l)}`,
    `${l.duration_days}d`,
    photos === null ? 'Unlimited Photos' : `Max ${photos} Photos`,
  ].join(' · ');
}
