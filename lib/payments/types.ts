export type PaymentPurpose =
  | 'pick_n_drop'
  | 'vehicle_booking'
  | 'bulletin_subscription'
  | 'bulletin_post_pass'
  | 'print_order'
  | 'print_order_with_delivery'
  | 'print_pro_subscription'
  | 'resource_booking'
  | 'booking_pro_subscription'
  | 'stay_pro_subscription'
  | 'shop_order'
  | 'shop_order_with_delivery'
  | 'restaurant_order'
  | 'restaurant_order_with_delivery'
  | 'catalogue_pro_subscription'
  | 'restaurant_pro_subscription'
  | 'real_estate_boost_30d'
  | 'agent_pro_subscription'
  | 'bus_ticket';

export type PaymentProvider = 'manual_upi' | 'razorpay';

export type PaymentIntentStatus =
  | 'awaiting_payment'
  | 'pending_manual'
  | 'succeeded'
  | 'failed'
  | 'rejected'
  | 'refunded';

export interface PaymentIntentRecord {
  id: string;
  intent_code: string;
  user_id: string;
  hub_id?: string | null;
  purpose: PaymentPurpose;
  reference_id: string;
  print_order_id?: string | null;
  resource_booking_id?: string | null;
  bus_ticket_booking_id?: string | null;
  real_estate_listing_id?: string | null;
  amount_inr: number;
  base_amount_inr?: number | null;
  discount_inr?: number;
  convenience_fee_inr?: number;
  promo_code_id?: string | null;
  /** v40-F1: DD oodle Credits deducted from this intent (first-party purposes only). */
  credit_applied_inr?: number | null;
  /** v40-F1: customer opted into the Founding Partner cohort for this plan payment. */
  founding_enrollment_requested?: boolean | null;
  /** v40-F1: prepaid bonus days granted on fulfillment. */
  bonus_days_granted?: number | null;
  provider: PaymentProvider;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  upi_utr_ref: string | null;
  payment_proof_path: string | null;
  status: PaymentIntentStatus;
  refund_utr_ref: string | null;
  refund_notes: string | null;
  verified_by: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export type VehicleBookingMode = 'full_vehicle' | 'per_seat' | 'both';
export type VehiclePricingModel = 'hourly' | 'daily' | 'per_km' | 'fixed_route';
export type VehicleBookingStatus =
  | 'soft_hold'
  | 'pending_payment_confirm'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'expired';

export interface VehicleFixedRoute {
  origin: string;
  destination: string;
  fare_inr: number;
  full_vehicle_fare_inr?: number;
  duration_label?: string;
}

function pickRouteText(row: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (v && typeof v === 'object') {
      const nested = (v as Record<string, unknown>).name ?? (v as Record<string, unknown>).label;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
  }
  return '';
}

function pickRouteNumber(row: Record<string, unknown>, keys: string[]): number {
  for (const k of keys) {
    const n = Number(row[k]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/**
 * v27a — Normalizes `vehicle_listings.fixed_routes` JSON into `VehicleFixedRoute`.
 * Seeded / legacy rows use `from` / `to` / `duration_hours` (and occasionally
 * `route_name` / `label` like "A → B") while the UI expects `origin` / `destination`,
 * which previously rendered "undefined → undefined" in the route/tariff picker.
 * Array order is preserved so `route:<idx>` pricing keys still match the server RPC.
 */
export function normalizeVehicleFixedRoutes(raw: unknown): VehicleFixedRoute[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    let origin = pickRouteText(row, ['origin', 'from', 'from_location', 'source', 'start', 'origin_name', 'from_hub']);
    let destination = pickRouteText(row, ['destination', 'to', 'to_location', 'dest', 'end', 'destination_name', 'to_hub']);
    if (!origin || !destination) {
      const name = pickRouteText(row, ['route_name', 'label', 'name', 'title']);
      const parts = name.split(/\s*(?:→|->|↔|–|—)\s*|\s+(?:to|-)\s+/i).filter(Boolean);
      if (!origin && parts[0]) origin = parts[0];
      if (!destination && parts[1]) destination = parts[1];
      if (!origin && !destination && name) origin = name;
    }
    const hours = pickRouteNumber(row, ['duration_hours', 'hours']);
    const durationLabel =
      pickRouteText(row, ['duration_label', 'duration']) ||
      (hours > 0 ? `${hours} hr${hours === 1 ? '' : 's'}` : '');
    const fullFare = pickRouteNumber(row, ['full_vehicle_fare_inr', 'full_fare_inr']);
    return {
      origin: origin || `Route ${idx + 1}`,
      destination: destination || 'Destination',
      fare_inr: pickRouteNumber(row, ['fare_inr', 'fare_per_seat_inr', 'seat_fare_inr', 'fare', 'price_inr', 'price']),
      ...(fullFare > 0 ? { full_vehicle_fare_inr: fullFare } : {}),
      ...(durationLabel ? { duration_label: durationLabel } : {}),
    };
  });
}

export interface VehicleListingRecord {
  id: string;
  origin_hub_id?: string | null;
  destination_hub_ids?: string[] | null;
  category_id?: string | null;
  locality_id?: string | null;
  custom_tags?: string[] | null;
  vehicle_id: string | null;
  owner_id: string;
  driver_id: string | null;
  vehicle_type_id: string;
  title: string;
  description: string | null;
  stand_locality: string;
  lat: number;
  lng: number;
  booking_mode: VehicleBookingMode;
  total_seats: number;
  pricing_model: VehiclePricingModel;
  rate_hourly_inr: number | null;
  rate_daily_inr: number | null;
  rate_per_km_inr: number | null;
  fixed_routes: VehicleFixedRoute[];
  advance_percent: number;
  with_driver: boolean;
  features: string[];
  thumbnail_url: string | null;
  image_urls: string[];
  panorama_url: string | null;
  is_active: boolean;
  is_verified: boolean;
  created_at: string;
  updated_at: string;
  /** v40-U1 storefront parity columns */
  panorama_360_urls?: string[] | null;
  seat_layout_json?: unknown;
  vehicle_category?: string | null;
  payment_policy?: string | null;
  fixed_token_inr?: number | null;
  allow_pnd_enlistment?: boolean | null;
  linked_listing_id?: string | null;
  blocked_dates?: string[] | null;
  vehicle_reg_no?: string | null;
  /** v41d shared vehicle stand / booking counter links */
  stand_mode?: 'independent' | 'public_stand' | 'booking_counter' | null;
  transport_stand_id?: string | null;
  counter_listing_id?: string | null;
  counter_link_status?: 'not_required' | 'pending_counter_confirm' | 'confirmed_by_counter' | 'declined_by_counter' | null;
  allow_counter_staff_ops?: boolean | null;
}

export interface VehicleAvailabilityBlockRecord {
  id: string;
  vehicle_listing_id: string;
  start_time: string;
  end_time: string;
  reason: 'offline_booking' | 'maintenance' | 'personal';
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface VehicleBookingRecord {
  id: string;
  hub_id?: string | null;
  booking_code: string;
  vehicle_listing_id: string;
  customer_id: string;
  payment_intent_id: string | null;
  booking_mode: 'full_vehicle' | 'per_seat';
  seats_booked: number;
  start_time: string;
  end_time: string;
  pickup_location: string;
  dropoff_location: string | null;
  instructions: string | null;
  total_fare_inr: number;
  advance_amount_inr: number;
  balance_due_inr: number;
  status: VehicleBookingStatus;
  hold_expires_at: string | null;
  start_otp: string | null;
  end_otp: string | null;
  created_at: string;
  updated_at: string;
  /** v40-SIM1 */
  seat_labels?: string[] | null;
  payment_policy?: string | null;
  checked_in_at?: string | null;
  balance_collected_at?: string | null;
  owner_confirmed_at?: string | null;
}

export const ALLOWED_PAYMENT_PURPOSES: readonly PaymentPurpose[] = [
  'pick_n_drop',
  'vehicle_booking',
  'bulletin_subscription',
  'bulletin_post_pass',
  'print_order',
  'print_order_with_delivery',
  'print_pro_subscription',
  'resource_booking',
  'booking_pro_subscription',
  'stay_pro_subscription',
  'shop_order',
  'shop_order_with_delivery',
  'restaurant_order',
  'restaurant_order_with_delivery',
  'catalogue_pro_subscription',
  'restaurant_pro_subscription',
  'real_estate_boost_30d',
  'agent_pro_subscription',
  'bus_ticket',
] as const;

export function isPaymentPurpose(value: unknown): value is PaymentPurpose {
  return (
    typeof value === 'string' &&
    (ALLOWED_PAYMENT_PURPOSES as readonly string[]).includes(value)
  );
}

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Builds canonical UPI deep-link and payee metadata for any central payment intent.
 */
export function buildPlatformUpiDetails(params: {
  intentCode: string;
  amountInr: number;
  purpose: PaymentPurpose;
  upiIdOverride?: string | null;
  upiPayeeNameOverride?: string | null;
}): {
  upi_id: string;
  upi_payee_name: string;
  upi_deep_link: string;
} {
  const upiId = (
    params.upiIdOverride?.trim() ||
    process.env.PLATFORM_UPI_ID ||
    process.env.PICK_N_DROP_UPI_ID ||
    'ddoodle.escrow@upi'
  ).trim();
  const payeeName = (
    params.upiPayeeNameOverride?.trim() ||
    process.env.PLATFORM_UPI_PAYEE_NAME ||
    process.env.PICK_N_DROP_UPI_NAME ||
    'DD oodle Escrow'
  ).trim();

  const formattedAmount = Math.max(0, Number(params.amountInr) || 0).toFixed(2);
  // v40-SIM1: unified plan checkouts keep the legacy `bulletin_subscription` key; show
  // "plan subscription" in the payer's UPI app note instead of the stale wording.
  const purposeLabel =
    params.purpose === 'bulletin_subscription'
      ? 'plan subscription'
      : params.purpose.replace(/_/g, ' ');
  const note = `${params.intentCode} ${purposeLabel}`.slice(0, 50);

  const upiDeepLink = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
    payeeName
  )}&am=${encodeURIComponent(formattedAmount)}&cu=INR&tn=${encodeURIComponent(
    note
  )}`;

  return {
    upi_id: upiId,
    upi_payee_name: payeeName,
    upi_deep_link: upiDeepLink,
  };
}
