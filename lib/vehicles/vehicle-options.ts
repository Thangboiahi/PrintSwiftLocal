/**
 * v40-U1 — shared vehicle storefront vocabulary (vehicle_listings columns added
 * in 20261230_v40u1_vehicle_starter_and_sync.sql).
 */

export type VehicleServiceCategory =
  | 'intercity_bus'
  | 'intercity_bolero'
  | 'intercity_sumo'
  | 'local_charter'
  | 'rental';

export type VehiclePaymentPolicy =
  | 'full_online'
  | 'fixed_token_plus_cash'
  | 'percentage_escrow'
  | 'pay_at_counter';

export const VEHICLE_SERVICE_CATEGORY_OPTIONS: ReadonlyArray<{
  value: VehicleServiceCategory;
  label: string;
  description: string;
  mode: 'intercity' | 'local';
}> = [
  { value: 'intercity_bus', label: 'Intercity Bus', description: 'Fixed route · per-seat tickets', mode: 'intercity' },
  { value: 'intercity_bolero', label: 'Intercity Bolero', description: 'Fixed route · 7-seat shared trips', mode: 'intercity' },
  { value: 'intercity_sumo', label: 'Intercity Sumo', description: 'Fixed route · 9-seat shared trips', mode: 'intercity' },
  { value: 'local_charter', label: 'Local Charter / Taxi', description: 'Hire the whole vehicle by hour, day or km', mode: 'local' },
  { value: 'rental', label: 'Self-Drive / Rental', description: 'Daily rental with or without driver', mode: 'local' },
];

export const VEHICLE_PAYMENT_POLICY_OPTIONS: ReadonlyArray<{
  value: VehiclePaymentPolicy;
  label: string;
  description: string;
}> = [
  { value: 'full_online', label: 'Full Online', description: 'Customer pays the full fare by UPI when booking.' },
  { value: 'fixed_token_plus_cash', label: 'Fixed ₹ Token + Counter Cash', description: 'A small fixed token holds the seat; the rest is paid in cash.' },
  { value: 'percentage_escrow', label: 'Advance %', description: 'A % advance is held safely by DD oodle until the trip.' },
  { value: 'pay_at_counter', label: 'Pay at Counter', description: 'No online payment — pay fully at the stand / counter.' },
];

export const isIntercityCategory = (c: string | null | undefined): boolean =>
  c === 'intercity_bus' || c === 'intercity_bolero' || c === 'intercity_sumo';

export const isVehicleServiceCategory = (v: unknown): v is VehicleServiceCategory =>
  VEHICLE_SERVICE_CATEGORY_OPTIONS.some((o) => o.value === v);

export const isVehiclePaymentPolicy = (v: unknown): v is VehiclePaymentPolicy =>
  VEHICLE_PAYMENT_POLICY_OPTIONS.some((o) => o.value === v);

export type PndVehicleTier =
  | 'cycle_rickshaw'
  | 'two_wheeler'
  | 'e_rickshaw'
  | 'mini_van'
  | 'pickup_truck';

/**
 * Maps a vehicle type (slug / name) to a Pick N Drop tier. Intercity buses,
 * coaches and heavy commercial classes are excluded from on-demand PnD.
 */
export function matchPndTierForVehicle(
  slug: string | null | undefined,
  name?: string | null | undefined,
  category?: string | null | undefined
): PndVehicleTier | null {
  if (category === 'intercity_bus') return null;
  const combined = `${slug || ''} ${name || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!combined) return null;
  if (
    /\b(bus|minibus|mini bus|coach|traveller|traveler|lorry|heavy|tipper|dump|tractor|ambulance|jcb)\b/.test(
      combined
    )
  ) {
    return null;
  }
  if (/\b(e rickshaw|erickshaw|e auto|auto rickshaw|auto|tuk tuk)\b/.test(combined)) return 'e_rickshaw';
  if (/\b(cycle rickshaw|cycle|pedicab|rickshaw)\b/.test(combined)) return 'cycle_rickshaw';
  if (/\b(two wheeler|2 wheeler|scooty|scooter|bike|motorbike|motorcycle|moped)\b/.test(combined)) return 'two_wheeler';
  if (/\b(pickup truck|pickup|bolero|tata ace|ace|chota hathi|goods carrier|mini truck)\b/.test(combined)) return 'pickup_truck';
  if (/\b(sumo|mini van|minivan|van|alto|omni|eeco|taxi|cab|hatchback|small car|car|suv|sedan)\b/.test(combined)) return 'mini_van';
  return null;
}
