// =============================================================================
// Sprint v33a: Inter-City Bus & Counter Ticketing Types & Seat Layout Engine
// =============================================================================

export type BusVehicleCategory =
  | 'ac_bus'
  | 'non_ac_bus'
  | 'semi_sleeper'
  | 'sumo_cruiser'
  | 'winger_van';

export type BusSeatLayout =
  | '2x2_32'
  | '2x1_24'
  | 'sumo_10'
  | 'winger_13'
  | 'counter_quota';

export type BusScheduleStatus =
  | 'scheduled'
  | 'boarding'
  | 'departed'
  | 'completed'
  | 'cancelled';

export type BusTicketStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'boarded'
  | 'cancelled'
  | 'no_show';

export type SeatPricingMode = 'per_seat' | 'per_person';
export type SeatMatrixCellType = 'seat' | 'pathway' | 'driver';

import type { SeatTier, TierFaresMap } from '@/lib/vehicles/seat-pricing';

export interface SeatMatrixCell {
  row: number;
  col: number;
  cell_type: SeatMatrixCellType;
  seat_label: string;
  price_inr: number;
  tier?: SeatTier | null;
}

export type ListingBookingMode =
  | 'none'
  | 'slot_hourly'
  | 'day_hall'
  | 'nightly_stay'
  | 'per_seat_matrix'
  | 'per_person'
  | 'appointment_slot';

export const LISTING_BOOKING_MODE_OPTIONS: ReadonlyArray<{
  value: ListingBookingMode;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'none',
    label: 'Bookings Disabled (Directory Only)',
    shortLabel: 'Disabled',
    description: 'No online booking CTA shown on public cards.',
  },
  {
    value: 'slot_hourly',
    label: 'Hourly / Slot Booking (Turf, Studio, Court)',
    shortLabel: 'Hourly Slots',
    description: 'Time-slot availability grid with peak & off-peak hourly rates.',
  },
  {
    value: 'day_hall',
    label: 'Full-Day Hall / Event Space',
    shortLabel: 'Full-Day Hall',
    description: 'Full-day reservation for event halls, conference rooms & lawns.',
  },
  {
    value: 'nightly_stay',
    label: 'Nightly Stay (Hotel, Homestay, Guest House)',
    shortLabel: 'Nightly Stay',
    description: 'Check-in & check-out date selector with room inventory.',
  },
  {
    value: 'per_seat_matrix',
    label: 'Per-Seat 2D Vehicle Matrix (Bus, Sumo, Cruiser)',
    shortLabel: '2D Seat Map',
    description: 'Interactive cabin seat grid with per-seat custom pricing.',
  },
  {
    value: 'per_person',
    label: 'Per-Person Shared Cab / Bus / Tour (Open Seating)',
    shortLabel: 'Per-Person',
    description: 'Passenger counter at a flat per-person fare without seat grid.',
  },
  {
    value: 'appointment_slot',
    label: 'Appointment Slot (Clinic, Salon, Service Desk)',
    shortLabel: 'Appointment',
    description: 'Bookable time slots for walk-in appointments and consultations.',
  },
];

export interface BusRoutePoint {
  name: string;
  locality_id?: string | null;
  time_offset_mins?: number;
  landmark?: string;
}

export type WaypointFareMode = 'relative_delta' | 'fixed';

/** v40y/v43a/v43e: Ordered intermediate stop between origin_city and destination_city */
export interface BusRouteWaypoint {
  stop_name: string;
  locality?: string | null;
  hub_id?: string | null;
  offset_mins: number;
  boarding_allowed: boolean;
  dropping_allowed: boolean;
  segment_fare_from_origin_inr?: number | null;
  /** v43e: Auto-calculated cumulative road distance (km) from Origin */
  distance_km?: number | null;
  /** v43e: 'relative_delta' dynamically tracks base_fare_inr + fare_delta_inr */
  fare_mode?: WaypointFareMode;
  /** v43e: Signed delta (e.g. -1200, -500, +200) applied to Route Base Fare */
  fare_delta_inr?: number | null;
  /** v43f: Highlight as a major city/hub endpoint in search & Explore */
  is_major_endpoint?: boolean;
  lat?: number | null;
  lng?: number | null;
}

export interface OrderedRouteStop {
  index: number;
  stop_name: string;
  locality?: string | null;
  offset_mins: number;
  estimated_time_label?: string;
  kind: 'origin' | 'waypoint' | 'destination';
  boarding_allowed: boolean;
  dropping_allowed: boolean;
  is_major_endpoint?: boolean;
  segment_fare_from_origin_inr: number | null;
  distance_km?: number | null;
  fare_mode?: WaypointFareMode;
  fare_delta_inr?: number | null;
  lat?: number | null;
  lng?: number | null;
}

export interface VehicleRouteAssignmentRecord {
  id: string;
  vehicle_listing_id: string;
  route_id: string;
  owner_id: string;
  fare_override_inr: number | null;
  tier_fares_override_json: TierFaresMap;
  seat_price_overrides_json: Record<string, number>;
  duration_override_mins: number | null;
  assigned_driver_user_id?: string | null;
  default_blocked_seats?: string[];
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface BusRouteRecord {
  id: string;
  owner_id?: string | null;
  listing_id?: string | null;
  vehicle_listing_id?: string | null;
  hub_id: string | null;
  route_name: string;
  origin_city: string;
  destination_city: string;
  boarding_points: BusRoutePoint[];
  dropping_points: BusRoutePoint[];
  /** v40y: ordered intermediate stations + GIN-indexed corridor search */
  waypoints?: BusRouteWaypoint[];
  corridor_stops?: string[];
  supports_reverse_leg?: boolean;
  return_route_id?: string | null;
  vehicle_category: BusVehicleCategory;
  seat_layout: BusSeatLayout;
  seat_pricing_mode?: SeatPricingMode;
  seat_matrix_rows?: number;
  seat_matrix_cols?: number;
  seat_matrix_json?: SeatMatrixCell[];
  /** v43a: Route-level tier fares & cached map geometry */
  tier_fares_json?: TierFaresMap;
  /** v43f: Waypoint-to-waypoint segment pricing & seat reuse */
  min_segment_fare_inr?: number;
  stop_pair_fares_json?: Record<string, number>;
  allow_segment_seat_reuse?: boolean;
  origin_lat?: number | null;
  origin_lng?: number | null;
  destination_lat?: number | null;
  destination_lng?: number | null;
  route_polyline?: string | null;
  route_distance_km?: number | null;
  total_seats: number;
  base_fare_inr: number;
  estimated_duration_mins: number | null;
  default_departure_times?: string[];
  default_operating_weekdays?: number[];
  default_turnaround_mins?: number;
  reporting_time_mins?: number;
  origin_stand_id?: string | null;
  origin_counter_listing_id?: string | null;
  origin_counter_link_status?: string | null;
  allow_origin_counter_staff_ops?: boolean;
  counter_commission_type?: '' | 'flat_per_seat' | 'percent' | null;
  counter_commission_value?: number | null;
  // v42m independent doorstep pickup & drop-off policy
  custom_pickup_enabled?: boolean;
  custom_pickup_fee_inr?: number;
  custom_pickup_fee_mode?: 'per_booking' | 'per_seat';
  custom_pickup_radius_km?: number | null;
  custom_pickup_area_note?: string | null;
  custom_dropoff_enabled?: boolean;
  custom_dropoff_fee_inr?: number;
  custom_dropoff_fee_mode?: 'per_booking' | 'per_seat';
  custom_dropoff_radius_km?: number | null;
  custom_dropoff_area_note?: string | null;
  amenities: string[];
  is_active: boolean;
  // v42p archive & immutable snapshot fields
  archived_at?: string | null;
  archive_reason?: string | null;
  archive_snapshot?: {
    route_name?: string | null;
    origin_city?: string | null;
    destination_city?: string | null;
    base_fare_inr?: number;
    estimated_duration_mins?: number | null;
    total_seats?: number;
    vehicle_title?: string | null;
    vehicle_reg_no?: string | null;
    waypoints?: BusRouteWaypoint[];
    boarding_points?: BusRoutePoint[];
    dropping_points?: BusRoutePoint[];
    total_trips_run?: number;
    total_tickets_sold?: number;
    total_boarded?: number;
    total_revenue_inr?: number;
    last_departure_date?: string | null;
  } | null;
  created_at?: string;
  updated_at?: string;
  // Hydrated join info
  listing_title?: string;
  listing_locality?: string;
  listing_verified?: boolean;
  listing_phone?: string | null;
  vehicle_title?: string;
  vehicle_stand_locality?: string;
  vehicle_verified?: boolean;
  vehicle_phone?: string | null;
  vehicle_thumbnail_url?: string | null;
  vehicle_category_id?: string | null;
  vehicle_subcategory_id?: string | null;
  // v43a hydrated M:N assignment context
  assignment?: VehicleRouteAssignmentRecord | null;
  assigned_vehicle_count?: number;
}

export interface BusScheduleRecord {
  id: string;
  route_id: string;
  listing_id?: string | null;
  vehicle_listing_id?: string | null;
  hub_id: string | null;
  travel_date: string; // YYYY-MM-DD
  departure_time: string; // HH:MM:SS or HH:MM
  arrival_time: string | null;
  vehicle_reg_no: string | null;
  driver_user_id?: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  fare_inr: number;
  total_seats: number;
  seat_pricing_mode?: SeatPricingMode;
  seat_matrix_snapshot?: SeatMatrixCell[];
  blocked_seats: string[];
  status: BusScheduleStatus;
  notes: string | null;
  // v42i series & snapshot metadata
  schedule_group_id?: string | null;
  recurrence_rule?: Record<string, unknown> | null;
  delay_buffer_mins?: number;
  fare_adjustment_mode?: 'route_default' | 'flat_delta' | 'percent_delta';
  fare_adjustment_value?: number;
  stops_snapshot?: Array<{
    stop_name: string;
    locality?: string | null;
    kind: 'origin' | 'waypoint' | 'destination';
    offset_mins: number;
    eta_date: string;
    eta_time: string;
    day_offset: number;
    boarding_allowed: boolean;
    dropping_allowed: boolean;
    segment_fare_from_origin_inr: number | null;
  }>;
  // v42m doorstep policy snapshot
  custom_pickup_enabled?: boolean;
  custom_pickup_fee_inr?: number;
  custom_pickup_fee_mode?: 'per_booking' | 'per_seat';
  custom_dropoff_enabled?: boolean;
  custom_dropoff_fee_inr?: number;
  custom_dropoff_fee_mode?: 'per_booking' | 'per_seat';
  // v43a cached route geometry snapshot
  route_polyline_snapshot?: string | null;
  // v42p archive fields
  archived_at?: string | null;
  archive_reason?: string | null;
  archive_summary?: {
    route_name?: string | null;
    origin_city?: string | null;
    destination_city?: string | null;
    vehicle_title?: string | null;
    vehicle_reg_no?: string | null;
    driver_name?: string | null;
    driver_phone?: string | null;
    travel_date?: string | null;
    departure_time?: string | null;
    arrival_time?: string | null;
    total_seats?: number;
    booked_seats?: number;
    boarded_count?: number;
    cancelled_count?: number;
    upi_revenue_inr?: number;
    offline_revenue_inr?: number;
    counter_commission_inr?: number;
    stops_snapshot?: unknown[];
  } | null;
  created_at?: string;
  updated_at?: string;
  // Joined route + listing metadata
  route?: BusRouteRecord;
  available_seats_count?: number;
  booked_seats_count?: number;
}

export interface BusTicketBookingRecord {
  id: string;
  booking_code: string;
  schedule_id: string;
  route_id: string;
  listing_id?: string | null;
  vehicle_listing_id?: string | null;
  hub_id: string | null;
  user_id: string | null;
  passenger_name: string;
  passenger_phone: string;
  passenger_age: number | null;
  boarding_point: string;
  dropping_point: string | null;
  boarding_stop_index?: number;
  dropping_stop_index?: number | null;
  seat_numbers: string[];
  seat_count: number;
  unit_fare_inr: number;
  total_fare_inr: number;
  booking_source: 'online' | 'counter_walkin';
  status: BusTicketStatus;
  boarding_otp: string | null;
  // v42m doorstep pickup/drop fields
  pickup_mode?: 'standard_stop' | 'custom_home';
  custom_pickup_lat?: number | null;
  custom_pickup_lng?: number | null;
  custom_pickup_address?: string | null;
  custom_pickup_landmark?: string | null;
  custom_pickup_fee_inr?: number;
  pickup_status?: 'pending' | 'en_route' | 'picked_up' | 'skipped';
  dropoff_mode?: 'standard_stop' | 'custom_home';
  custom_dropoff_lat?: number | null;
  custom_dropoff_lng?: number | null;
  custom_dropoff_address?: string | null;
  custom_dropoff_landmark?: string | null;
  custom_dropoff_fee_inr?: number;
  dropoff_status?: 'pending' | 'dropped_off';
  // v42p immutable ticket stub snapshot fields
  travel_date_snapshot?: string | null;
  departure_time_snapshot?: string | null;
  route_name_snapshot?: string | null;
  vehicle_reg_no_snapshot?: string | null;
  offline_payment_method?: string | null;
  offline_amount_paid_inr?: number;
  payment_intent_id: string | null;
  boarded_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at?: string;
  // Hydrated join metadata
  route_name?: string;
  origin_city?: string;
  destination_city?: string;
  travel_date?: string;
  departure_time?: string;
  arrival_time?: string | null;
  vehicle_reg_no?: string | null;
  vehicle_category?: BusVehicleCategory;
  operator_name?: string;
}

export const BUS_VEHICLE_CATEGORY_LABELS: Record<BusVehicleCategory, string> = {
  ac_bus: 'AC Coach',
  non_ac_bus: 'Non-AC Bus',
  semi_sleeper: 'Semi-Sleeper',
  sumo_cruiser: 'Sumo / Cruiser',
  winger_van: 'Winger Van',
};

export const BUS_SEAT_LAYOUT_LABELS: Record<BusSeatLayout, string> = {
  '2x2_32': '2×2 Bus (32 Seats)',
  '2x1_24': '2×1 Semi-Sleeper (24 Seats)',
  sumo_10: '10-Seat Sumo / Cruiser',
  winger_13: '13-Seat Winger',
  counter_quota: 'Counter Quota Seats',
};

export const BUS_SEAT_LAYOUT_DEFAULT_COUNTS: Record<BusSeatLayout, number> = {
  '2x2_32': 32,
  '2x1_24': 24,
  sumo_10: 10,
  winger_13: 13,
  counter_quota: 20,
};

export const DESTINATION_CITY_PRESETS = [
  'Imphal',
  'Aizawl',
  'Silchar',
  'Guwahati',
  'Dimapur',
  'Moreh',
  'Kangpokpi',
] as const;

export const TURF_RESOURCE_TYPES = [
  { value: 'turf_pitch', label: 'Turf Pitch' },
  { value: 'court', label: 'Sports Court' },
  { value: 'venue_hall', label: 'Venue / Community Hall' },
  { value: 'studio', label: 'Studio / Turf Arena' },
  { value: 'equipment', label: 'Equipment / Gear' },
] as const;

export const TURF_SURFACE_OPTIONS = [
  { value: 'FIFA Artificial Grass', label: 'FIFA Artificial Grass' },
  { value: 'AstroTurf Pro', label: 'AstroTurf Pro' },
  { value: 'Indoor Hardwood', label: 'Indoor Hardwood' },
  { value: 'Synthetic Acrylic Court', label: 'Synthetic Acrylic Court' },
  { value: 'Natural Grass', label: 'Natural Grass' },
  { value: 'Clay / Red Earth', label: 'Clay / Red Earth' },
  { value: 'Outdoor Concrete', label: 'Outdoor Concrete' },
] as const;

export const TURF_TEAM_SIZE_OPTIONS = [
  { value: '5v5', label: '5v5 Futsal' },
  { value: '7v7', label: '7v7 Turf' },
  { value: '9v9', label: '9v9 Pitch' },
  { value: '11v11', label: '11v11 Full Ground' },
  { value: 'Singles / Doubles', label: 'Singles / Doubles' },
] as const;

export interface SeatCell {
  kind: 'seat' | 'aisle' | 'driver' | 'empty';
  seatNo?: string;
  label?: string;
}

export interface BusSeatLayoutGrid {
  columns: number;
  rows: SeatCell[][];
  allSeatNumbers: string[];
}

/**
 * Generates deterministic cabin seat maps for Lamka/Manipur inter-city coaches,
 * Sumo/Cruiser taxis, 13-seat Wingers, and Counter Quota buses.
 */
export function buildBusSeatLayoutGrid(
  layout: BusSeatLayout,
  totalSeats?: number
): BusSeatLayoutGrid {
  const rows: SeatCell[][] = [];
  const allSeatNumbers: string[] = [];

  if (layout === 'sumo_10') {
    // 10-seat Sumo/Cruiser: Front (Driver + F1), Middle (M1, M2, M3, M4), Rear facing (R1, R2, R3, R4, R5)
    const seatRows: SeatCell[][] = [
      [
        { kind: 'seat', seatNo: 'F1', label: 'F1 (Front)' },
        { kind: 'empty' },
        { kind: 'empty' },
        { kind: 'driver', label: 'Driver' },
      ],
      [
        { kind: 'seat', seatNo: 'M1', label: 'M1' },
        { kind: 'seat', seatNo: 'M2', label: 'M2' },
        { kind: 'seat', seatNo: 'M3', label: 'M3' },
        { kind: 'seat', seatNo: 'M4', label: 'M4' },
      ],
      [
        { kind: 'seat', seatNo: 'R1', label: 'R1' },
        { kind: 'seat', seatNo: 'R2', label: 'R2' },
        { kind: 'seat', seatNo: 'R3', label: 'R3' },
        { kind: 'seat', seatNo: 'R4', label: 'R4' },
      ],
      [
        { kind: 'empty' },
        { kind: 'seat', seatNo: 'R5', label: 'R5 (Back)' },
        { kind: 'empty' },
        { kind: 'empty' },
      ],
    ];
    for (const r of seatRows) {
      rows.push(r);
      for (const c of r) {
        if (c.kind === 'seat' && c.seatNo) allSeatNumbers.push(c.seatNo);
      }
    }
    return { columns: 4, rows, allSeatNumbers };
  }

  if (layout === 'winger_13') {
    const seatRows: SeatCell[][] = [
      [
        { kind: 'seat', seatNo: '1A', label: '1A' },
        { kind: 'seat', seatNo: '1B', label: '1B' },
        { kind: 'aisle' },
        { kind: 'driver', label: 'Driver' },
      ],
      [
        { kind: 'seat', seatNo: '2A', label: '2A' },
        { kind: 'seat', seatNo: '2B', label: '2B' },
        { kind: 'aisle' },
        { kind: 'seat', seatNo: '2C', label: '2C' },
      ],
      [
        { kind: 'seat', seatNo: '3A', label: '3A' },
        { kind: 'seat', seatNo: '3B', label: '3B' },
        { kind: 'aisle' },
        { kind: 'seat', seatNo: '3C', label: '3C' },
      ],
      [
        { kind: 'seat', seatNo: '4A', label: '4A' },
        { kind: 'seat', seatNo: '4B', label: '4B' },
        { kind: 'aisle' },
        { kind: 'seat', seatNo: '4C', label: '4C' },
      ],
      [
        { kind: 'seat', seatNo: '5A', label: '5A' },
        { kind: 'seat', seatNo: '5B', label: '5B' },
        { kind: 'seat', seatNo: '5C', label: '5C' },
        { kind: 'seat', seatNo: '5D', label: '5D' },
      ],
    ];
    for (const r of seatRows) {
      rows.push(r);
      for (const c of r) {
        if (c.kind === 'seat' && c.seatNo) allSeatNumbers.push(c.seatNo);
      }
    }
    return { columns: 4, rows, allSeatNumbers };
  }

  if (layout === '2x1_24') {
    const count = Math.max(6, Math.min(45, totalSeats || 24));
    const numRows = Math.ceil(count / 3);
    rows.push([
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'aisle' },
      { kind: 'driver', label: 'Driver' },
    ]);
    let placed = 0;
    for (let r = 1; r <= numRows; r += 1) {
      const row: SeatCell[] = [];
      for (const col of ['A', 'B'] as const) {
        if (placed < count) {
          const seatNo = `${r}${col}`;
          row.push({ kind: 'seat', seatNo, label: seatNo });
          allSeatNumbers.push(seatNo);
          placed += 1;
        } else {
          row.push({ kind: 'empty' });
        }
      }
      row.push({ kind: 'aisle' });
      if (placed < count) {
        const seatNo = `${r}C`;
        row.push({ kind: 'seat', seatNo, label: seatNo });
        allSeatNumbers.push(seatNo);
        placed += 1;
      } else {
        row.push({ kind: 'empty' });
      }
      rows.push(row);
    }
    return { columns: 4, rows, allSeatNumbers };
  }

  if (layout === 'counter_quota') {
    const count = Math.max(4, Math.min(48, totalSeats || 20));
    const perRow = 4;
    const numRows = Math.ceil(count / perRow);
    let idx = 1;
    for (let r = 0; r < numRows; r += 1) {
      const row: SeatCell[] = [];
      for (let c = 0; c < perRow; c += 1) {
        if (idx <= count) {
          const seatNo = `S${String(idx).padStart(2, '0')}`;
          row.push({ kind: 'seat', seatNo, label: seatNo });
          allSeatNumbers.push(seatNo);
          idx += 1;
        } else {
          row.push({ kind: 'empty' });
        }
      }
      rows.push(row);
    }
    return { columns: 4, rows, allSeatNumbers };
  }

  // Default: 2x2_32 standard inter-city coach
  const count = Math.max(8, Math.min(60, totalSeats || 32));
  const numRows = Math.ceil(count / 4);
  rows.push([
    { kind: 'empty' },
    { kind: 'empty' },
    { kind: 'aisle' },
    { kind: 'empty' },
    { kind: 'driver', label: 'Driver' },
  ]);
  let placed = 0;
  for (let r = 1; r <= numRows; r += 1) {
    const row: SeatCell[] = [];
    for (const col of ['A', 'B'] as const) {
      if (placed < count) {
        const seatNo = `${r}${col}`;
        row.push({ kind: 'seat', seatNo, label: seatNo });
        allSeatNumbers.push(seatNo);
        placed += 1;
      } else {
        row.push({ kind: 'empty' });
      }
    }
    row.push({ kind: 'aisle' });
    for (const col of ['C', 'D'] as const) {
      if (placed < count) {
        const seatNo = `${r}${col}`;
        row.push({ kind: 'seat', seatNo, label: seatNo });
        allSeatNumbers.push(seatNo);
        placed += 1;
      } else {
        row.push({ kind: 'empty' });
      }
    }
    rows.push(row);
  }
  return { columns: 5, rows, allSeatNumbers };
}

export function formatClockTime12h(timeStr: string | null | undefined): string {
  if (!timeStr) return '—';
  const parts = timeStr.trim().split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? '0');
  if (!Number.isFinite(h)) return timeStr;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(Number.isFinite(m) ? m : 0).padStart(2, '0')} ${period}`;
}

export function formatDurationMins(mins: number | null | undefined): string {
  if (!mins || !Number.isFinite(mins) || mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function resolveWaypointFareInr(
  wp: Pick<BusRouteWaypoint, 'fare_mode' | 'fare_delta_inr' | 'segment_fare_from_origin_inr'>,
  baseFareInr: number
): number | null {
  const base = Math.max(0, Math.round(Number(baseFareInr) || 0));
  if (
    wp.fare_mode === 'relative_delta' &&
    wp.fare_delta_inr !== null &&
    wp.fare_delta_inr !== undefined &&
    Number.isFinite(Number(wp.fare_delta_inr))
  ) {
    return Math.max(0, Math.round(base + Number(wp.fare_delta_inr)));
  }
  if (
    wp.segment_fare_from_origin_inr !== null &&
    wp.segment_fare_from_origin_inr !== undefined &&
    Number.isFinite(Number(wp.segment_fare_from_origin_inr))
  ) {
    return Math.max(0, Math.round(Number(wp.segment_fare_from_origin_inr)));
  }
  return null;
}

export function normalizeBusRouteWaypoints(raw: unknown): BusRouteWaypoint[] {
  if (!Array.isArray(raw)) return [];
  const out: BusRouteWaypoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const stopName = String(obj.stop_name ?? obj.name ?? obj.label ?? '').trim();
    if (!stopName) continue;
    const rawOffset = Number(obj.offset_mins ?? obj.time_offset_mins ?? 0);
    const rawSeg =
      obj.segment_fare_from_origin_inr !== undefined &&
      obj.segment_fare_from_origin_inr !== null &&
      String(obj.segment_fare_from_origin_inr).trim() !== ''
        ? Number(obj.segment_fare_from_origin_inr)
        : null;
    const rawDist =
      obj.distance_km !== undefined &&
      obj.distance_km !== null &&
      String(obj.distance_km).trim() !== ''
        ? Number(obj.distance_km)
        : null;
    const rawDelta =
      obj.fare_delta_inr !== undefined &&
      obj.fare_delta_inr !== null &&
      String(obj.fare_delta_inr).trim() !== ''
        ? Number(obj.fare_delta_inr)
        : null;
    const rawMode = String(obj.fare_mode ?? '').trim().toLowerCase();
    const fareMode: WaypointFareMode | undefined =
      rawMode === 'relative_delta' || rawMode === 'fixed'
        ? rawMode
        : rawDelta !== null && Number.isFinite(rawDelta)
          ? 'relative_delta'
          : undefined;
    const rawLat = obj.lat !== undefined && obj.lat !== null && String(obj.lat).trim() !== '' ? Number(obj.lat) : null;
    const rawLng = obj.lng !== undefined && obj.lng !== null && String(obj.lng).trim() !== '' ? Number(obj.lng) : null;
    out.push({
      stop_name: stopName,
      locality: obj.locality ? String(obj.locality).trim() || null : null,
      hub_id: obj.hub_id ? String(obj.hub_id).trim() || null : null,
      offset_mins: Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0,
      boarding_allowed: obj.boarding_allowed !== false,
      dropping_allowed: obj.dropping_allowed !== false,
      segment_fare_from_origin_inr:
        rawSeg !== null && Number.isFinite(rawSeg) && rawSeg >= 0 ? Math.round(rawSeg) : null,
      distance_km:
        rawDist !== null && Number.isFinite(rawDist) && rawDist >= 0
          ? Math.round(rawDist * 10) / 10
          : null,
      fare_mode: fareMode,
      fare_delta_inr:
        rawDelta !== null && Number.isFinite(rawDelta) ? Math.round(rawDelta) : null,
      is_major_endpoint: obj.is_major_endpoint === true,
      lat: rawLat !== null && Number.isFinite(rawLat) ? rawLat : null,
      lng: rawLng !== null && Number.isFinite(rawLng) ? rawLng : null,
    });
  }
  return out;
}

function addMinutesToClock(clockTime: string | null | undefined, offsetMins: number): string | undefined {
  if (!clockTime) return undefined;
  const parts = clockTime.trim().split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? '0');
  if (!Number.isFinite(h)) return undefined;
  const total = ((h * 60 + (Number.isFinite(m) ? m : 0) + Math.max(0, Math.round(offsetMins))) % (24 * 60));
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return formatClockTime12h(`${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`);
}

export function buildOrderedRouteStops(
  route: Pick<BusRouteRecord, 'origin_city' | 'destination_city' | 'waypoints' | 'estimated_duration_mins' | 'base_fare_inr'> | null | undefined,
  departureTime?: string | null
): OrderedRouteStop[] {
  if (!route) return [];
  const wps = normalizeBusRouteWaypoints(route.waypoints);
  const lastOffset = wps.length > 0 ? wps[wps.length - 1].offset_mins : 0;
  const totalDuration =
    route.estimated_duration_mins && route.estimated_duration_mins > lastOffset
      ? route.estimated_duration_mins
      : lastOffset;

  const stops: OrderedRouteStop[] = [
    {
      index: 0,
      stop_name: route.origin_city,
      offset_mins: 0,
      estimated_time_label: addMinutesToClock(departureTime, 0),
      kind: 'origin',
      boarding_allowed: true,
      dropping_allowed: false,
      segment_fare_from_origin_inr: 0,
    },
  ];

  for (const wp of wps) {
    stops.push({
      index: stops.length,
      stop_name: wp.stop_name,
      locality: wp.locality ?? null,
      offset_mins: wp.offset_mins,
      estimated_time_label: addMinutesToClock(departureTime, wp.offset_mins),
      kind: 'waypoint',
      boarding_allowed: wp.boarding_allowed !== false,
      dropping_allowed: wp.dropping_allowed !== false,
      is_major_endpoint: Boolean(wp.is_major_endpoint),
      segment_fare_from_origin_inr: resolveWaypointFareInr(wp, Number(route.base_fare_inr) || 0),
      distance_km: wp.distance_km ?? null,
      fare_mode: wp.fare_mode,
      fare_delta_inr: wp.fare_delta_inr ?? null,
      lat: wp.lat ?? null,
      lng: wp.lng ?? null,
    });
  }

  stops.push({
    index: stops.length,
    stop_name: route.destination_city,
    offset_mins: totalDuration,
    estimated_time_label: totalDuration > 0 ? addMinutesToClock(departureTime, totalDuration) : undefined,
    kind: 'destination',
    boarding_allowed: false,
    dropping_allowed: true,
    segment_fare_from_origin_inr: Number.isFinite(Number(route.base_fare_inr))
      ? Math.round(Number(route.base_fare_inr))
      : null,
  });

  return stops;
}

function stopMatchesQuery(stopName: string, queryNorm: string): boolean {
  if (!queryNorm) return true;
  const s = stopName.trim().toLowerCase();
  return s === queryNorm || s.includes(queryNorm) || queryNorm.includes(s);
}

/**
 * Matches BOTH endpoints and ANY intermediate waypoint in strict travel order.
 * E.g. Moirang -> Imphal, Lamka -> Sairang Railway Station, Lengpui Airport -> Lamka.
 */
export function matchesCorridorSearch(
  route: Pick<BusRouteRecord, 'origin_city' | 'destination_city' | 'waypoints' | 'boarding_points' | 'dropping_points' | 'corridor_stops'> | null | undefined,
  originQuery: string,
  destQuery: string
): boolean {
  if (!route) return false;
  const oq = originQuery.trim().toLowerCase();
  const dq = destQuery.trim().toLowerCase();
  const oAny = !oq || oq === 'all';
  const dAny = !dq || dq === 'all';
  if (oAny && dAny) return true;

  const ordered = buildOrderedRouteStops({
    origin_city: route.origin_city,
    destination_city: route.destination_city,
    waypoints: route.waypoints,
    estimated_duration_mins: null,
    base_fare_inr: 0,
  });
  const boardingExtras = normalizeBusRoutePoints(route.boarding_points).map((p) => p.name);
  const droppingExtras = normalizeBusRoutePoints(route.dropping_points).map((p) => p.name);

  if (!oAny && !dAny) {
    let bIdx = -1;
    let dIdx = -1;
    for (const st of ordered) {
      const text = `${st.stop_name} ${st.locality || ''}`.trim();
      if (bIdx < 0 && stopMatchesQuery(text, oq)) bIdx = st.index;
      if (st.index > (bIdx >= 0 ? bIdx : -1) && stopMatchesQuery(text, dq)) {
        dIdx = st.index;
        break;
      }
    }
    if (bIdx >= 0 && dIdx > bIdx) return true;
    // Allow matching origin against boarding points and dest against dropping points
    const hitBoard = boardingExtras.some((n) => stopMatchesQuery(n, oq)) || stopMatchesQuery(route.origin_city, oq);
    const hitDrop = droppingExtras.some((n) => stopMatchesQuery(n, dq)) || stopMatchesQuery(route.destination_city, dq);
    if (hitBoard && hitDrop) return true;
    return false;
  }

  const singleQ = oAny ? dq : oq;
  if (ordered.some((st) => stopMatchesQuery(`${st.stop_name} ${st.locality || ''}`, singleQ))) {
    return true;
  }
  if (Array.isArray(route.corridor_stops) && route.corridor_stops.some((s) => stopMatchesQuery(s, singleQ))) {
    return true;
  }
  return boardingExtras.concat(droppingExtras).some((n) => stopMatchesQuery(n, singleQ));
}

export function computeSegmentFareInr(
  route: Pick<BusRouteRecord, 'origin_city' | 'destination_city' | 'waypoints' | 'estimated_duration_mins' | 'base_fare_inr'> | null | undefined,
  boardingStop: string,
  droppingStop: string,
  fallbackFareInr: number
): { fareInr: number; isSegmentFare: boolean } {
  const fallback = Math.max(0, Math.round(Number(fallbackFareInr) || 0));
  if (!route) return { fareInr: fallback, isSegmentFare: false };
  const wps = normalizeBusRouteWaypoints(route.waypoints);
  if (wps.length === 0) return { fareInr: fallback, isSegmentFare: false };

  const ordered = buildOrderedRouteStops({ ...route, base_fare_inr: fallback });
  const bNorm = boardingStop.trim().toLowerCase();
  const dNorm = droppingStop.trim().toLowerCase();
  const bStop = ordered.find((s) => bNorm && stopMatchesQuery(s.stop_name, bNorm));
  const dStop = ordered.find((s) => dNorm && stopMatchesQuery(s.stop_name, dNorm));
  if (!bStop || !dStop || bStop.index >= dStop.index) {
    return { fareInr: fallback, isSegmentFare: false };
  }
  if (dStop.segment_fare_from_origin_inr !== null) {
    const diff = Math.max(0, dStop.segment_fare_from_origin_inr - (bStop.segment_fare_from_origin_inr ?? 0));
    if (diff > 0) {
      return {
        fareInr: Math.round(diff),
        isSegmentFare: diff !== fallback,
      };
    }
  }
  return { fareInr: fallback, isSegmentFare: false };
}

export function buildReverseRouteWaypoints(
  waypoints: BusRouteWaypoint[],
  totalDurationMins: number | null | undefined,
  baseFareInr: number
): BusRouteWaypoint[] {
  const wps = normalizeBusRouteWaypoints(waypoints);
  if (wps.length === 0) return [];
  const lastOffset = wps[wps.length - 1].offset_mins;
  const totalDur = Math.max(lastOffset, Number(totalDurationMins) || lastOffset);
  const fullFare = Math.max(0, Math.round(Number(baseFareInr) || 0));
  return [...wps]
    .reverse()
    .map((wp) => {
      const eff = resolveWaypointFareInr(wp, fullFare);
      const revFare = eff !== null ? Math.max(0, fullFare - eff) : null;
      return {
        stop_name: wp.stop_name,
        locality: wp.locality ?? null,
        hub_id: wp.hub_id ?? null,
        offset_mins: Math.max(0, totalDur - wp.offset_mins),
        boarding_allowed: wp.dropping_allowed,
        dropping_allowed: wp.boarding_allowed,
        fare_mode: wp.fare_mode,
        fare_delta_inr: revFare !== null ? revFare - fullFare : null,
        segment_fare_from_origin_inr: revFare,
        is_major_endpoint: Boolean(wp.is_major_endpoint),
        lat: wp.lat ?? null,
        lng: wp.lng ?? null,
      };
    });
}

export function normalizeBusRoutePoints(raw: unknown): BusRoutePoint[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): BusRoutePoint | null => {
      if (typeof item === 'string' && item.trim()) {
        return { name: item.trim() };
      }
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const name = String(obj.name ?? obj.label ?? '').trim();
        if (!name) return null;
        return {
          name,
          locality_id: obj.locality_id ? String(obj.locality_id) : null,
          time_offset_mins: Number.isFinite(Number(obj.time_offset_mins))
            ? Number(obj.time_offset_mins)
            : 0,
          landmark: obj.landmark ? String(obj.landmark) : undefined,
        };
      }
      return null;
    })
    .filter((p): p is BusRoutePoint => p !== null);
}

// =============================================================================
// Sprint v35b: 2D Seat Matrix Builder & Per-Seat Pricing Helpers
// =============================================================================

export type SeatMatrixPresetKey = '2x2_32' | '2x1_24' | 'sumo_10' | 'winger_13';

export interface SeatMatrixPresetMeta {
  key: SeatMatrixPresetKey;
  label: string;
  shortLabel: string;
  rows: number;
  cols: number;
  defaultSeats: number;
}

export const SEAT_MATRIX_PRESETS: ReadonlyArray<SeatMatrixPresetMeta> = [
  {
    key: '2x2_32',
    label: '2×2 Bus (32 Seats)',
    shortLabel: '2×2 Bus (32)',
    rows: 8,
    cols: 5,
    defaultSeats: 32,
  },
  {
    key: '2x1_24',
    label: '2×1 Semi-Sleeper (24 Seats)',
    shortLabel: '2×1 Sleeper (24)',
    rows: 8,
    cols: 4,
    defaultSeats: 24,
  },
  {
    key: 'sumo_10',
    label: 'Sumo / Cruiser (10 Seats)',
    shortLabel: 'Sumo (10)',
    rows: 4,
    cols: 4,
    defaultSeats: 10,
  },
  {
    key: 'winger_13',
    label: 'Winger Van (13 Seats)',
    shortLabel: 'Winger (13)',
    rows: 5,
    cols: 4,
    defaultSeats: 13,
  },
];

export function defaultSeatLabelForCoord(row: number, col: number): string {
  const letters = 'ABCDEFGH';
  const colChar = letters[col] ?? String(col + 1);
  return `${row + 1}${colChar}`;
}

export function generatePresetSeatMatrix(
  preset: SeatMatrixPresetKey,
  baseFareInr: number
): { rows: number; cols: number; cells: SeatMatrixCell[] } {
  const fare = Math.max(0, Math.round(Number(baseFareInr) || 0));
  const cells: SeatMatrixCell[] = [];

  if (preset === '2x2_32') {
    const rows = 8;
    const cols = 5;
    for (let r = 0; r < rows; r += 1) {
      const colLabels = ['A', 'B', '', 'C', 'D'];
      for (let c = 0; c < cols; c += 1) {
        if (c === 2) {
          cells.push({
            row: r,
            col: c,
            cell_type: 'pathway',
            seat_label: '',
            price_inr: 0,
          });
        } else {
          cells.push({
            row: r,
            col: c,
            cell_type: 'seat',
            seat_label: `${r + 1}${colLabels[c]}`,
            price_inr: fare,
          });
        }
      }
    }
    return { rows, cols, cells };
  }

  if (preset === '2x1_24') {
    const rows = 8;
    const cols = 4;
    for (let r = 0; r < rows; r += 1) {
      const colLabels = ['A', 'B', '', 'C'];
      for (let c = 0; c < cols; c += 1) {
        if (c === 2) {
          cells.push({
            row: r,
            col: c,
            cell_type: 'pathway',
            seat_label: '',
            price_inr: 0,
          });
        } else {
          cells.push({
            row: r,
            col: c,
            cell_type: 'seat',
            seat_label: `${r + 1}${colLabels[c]}`,
            price_inr: fare,
          });
        }
      }
    }
    return { rows, cols, cells };
  }

  if (preset === 'sumo_10') {
    const rows = 4;
    const cols = 4;
    const layout: Array<Array<{ type: SeatMatrixCellType; label: string }>> = [
      [
        { type: 'seat', label: 'F1' },
        { type: 'seat', label: 'F2' },
        { type: 'pathway', label: '' },
        { type: 'driver', label: 'Driver' },
      ],
      [
        { type: 'seat', label: 'M1' },
        { type: 'seat', label: 'M2' },
        { type: 'seat', label: 'M3' },
        { type: 'seat', label: 'M4' },
      ],
      [
        { type: 'seat', label: 'R1' },
        { type: 'pathway', label: '' },
        { type: 'pathway', label: '' },
        { type: 'seat', label: 'R2' },
      ],
      [
        { type: 'seat', label: 'R3' },
        { type: 'pathway', label: '' },
        { type: 'pathway', label: '' },
        { type: 'seat', label: 'R4' },
      ],
    ];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const spec = layout[r][c];
        cells.push({
          row: r,
          col: c,
          cell_type: spec.type,
          seat_label: spec.label,
          price_inr: spec.type === 'seat' ? fare : 0,
        });
      }
    }
    return { rows, cols, cells };
  }

  // winger_13
  const rows = 5;
  const cols = 4;
  const layout: Array<Array<{ type: SeatMatrixCellType; label: string }>> = [
    [
      { type: 'seat', label: 'F1' },
      { type: 'pathway', label: '' },
      { type: 'pathway', label: '' },
      { type: 'driver', label: 'Driver' },
    ],
    [
      { type: 'seat', label: '1A' },
      { type: 'seat', label: '1B' },
      { type: 'pathway', label: '' },
      { type: 'seat', label: '1C' },
    ],
    [
      { type: 'seat', label: '2A' },
      { type: 'seat', label: '2B' },
      { type: 'pathway', label: '' },
      { type: 'seat', label: '2C' },
    ],
    [
      { type: 'seat', label: '3A' },
      { type: 'seat', label: '3B' },
      { type: 'pathway', label: '' },
      { type: 'seat', label: '3C' },
    ],
    [
      { type: 'seat', label: '4A' },
      { type: 'seat', label: '4B' },
      { type: 'seat', label: '4C' },
      { type: 'pathway', label: '' },
    ],
  ];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const spec = layout[r][c];
      cells.push({
        row: r,
        col: c,
        cell_type: spec.type,
        seat_label: spec.label,
        price_inr: spec.type === 'seat' ? fare : 0,
      });
    }
  }
  return { rows, cols, cells };
}

export function resizeSeatMatrix(
  existingCells: SeatMatrixCell[],
  nextRows: number,
  nextCols: number,
  baseFareInr: number
): SeatMatrixCell[] {
  const rows = Math.max(1, Math.min(20, Math.round(nextRows)));
  const cols = Math.max(1, Math.min(8, Math.round(nextCols)));
  const fare = Math.max(0, Math.round(Number(baseFareInr) || 0));
  const lookup = new Map<string, SeatMatrixCell>();
  for (const c of existingCells) {
    lookup.set(`${c.row}:${c.col}`, c);
  }
  const out: SeatMatrixCell[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const prev = lookup.get(`${r}:${c}`);
      if (prev) {
        out.push(prev);
      } else {
        out.push({
          row: r,
          col: c,
          cell_type: 'seat',
          seat_label: defaultSeatLabelForCoord(r, c),
          price_inr: fare,
        });
      }
    }
  }
  return out;
}

export function normalizeSeatMatrix(
  raw: unknown,
  fallbackFareInr: number
): SeatMatrixCell[] {
  if (!Array.isArray(raw)) return [];
  const fare = Math.max(0, Math.round(Number(fallbackFareInr) || 0));
  const out: SeatMatrixCell[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const row = Number(obj.row);
    const col = Number(obj.col);
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
      continue;
    }
    const rawType = String(obj.cell_type || 'seat').toLowerCase();
    const cellType: SeatMatrixCellType =
      rawType === 'pathway' || rawType === 'driver' ? rawType : 'seat';
    const rawLabel = String(obj.seat_label ?? '').trim();
    const rawPrice = Number(obj.price_inr);
    const rawTier = typeof obj.tier === 'string' ? obj.tier.trim().toLowerCase() : null;
    const validTier: SeatTier | null =
      cellType === 'seat' &&
      rawTier &&
      (['standard', 'front', 'window', 'sleeper', 'vip'] as const).includes(rawTier as SeatTier)
        ? (rawTier as SeatTier)
        : cellType === 'seat'
          ? row === 0
            ? 'front'
            : 'standard'
          : null;
    out.push({
      row,
      col,
      cell_type: cellType,
      seat_label:
        cellType === 'seat'
          ? rawLabel || defaultSeatLabelForCoord(row, col)
          : cellType === 'driver'
            ? rawLabel || 'Driver'
            : '',
      price_inr:
        cellType === 'seat'
          ? Number.isFinite(rawPrice) && rawPrice >= 0
            ? Math.round(rawPrice)
            : fare
          : 0,
      tier: validTier,
    });
  }
  return out;
}

export function getMatrixDimensions(cells: SeatMatrixCell[]): {
  rows: number;
  cols: number;
} {
  if (cells.length === 0) return { rows: 0, cols: 0 };
  let maxRow = 0;
  let maxCol = 0;
  for (const c of cells) {
    if (c.row > maxRow) maxRow = c.row;
    if (c.col > maxCol) maxCol = c.col;
  }
  return { rows: maxRow + 1, cols: maxCol + 1 };
}

export function summarizeSeatMatrix(
  cells: SeatMatrixCell[],
  fallbackFareInr: number
): {
  activeSeats: number;
  minPrice: number;
  maxPrice: number;
} {
  const seats = cells.filter((c) => c.cell_type === 'seat');
  if (seats.length === 0) {
    const f = Math.max(0, Math.round(Number(fallbackFareInr) || 0));
    return { activeSeats: 0, minPrice: f, maxPrice: f };
  }
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const s of seats) {
    const p =
      Number.isFinite(s.price_inr) && s.price_inr >= 0
        ? s.price_inr
        : fallbackFareInr;
    if (p < minPrice) minPrice = p;
    if (p > maxPrice) maxPrice = p;
  }
  return {
    activeSeats: seats.length,
    minPrice: Number.isFinite(minPrice) ? minPrice : 0,
    maxPrice: Number.isFinite(maxPrice) ? maxPrice : 0,
  };
}

export function computeSelectedSeatsFare(
  selectedSeatLabels: string[],
  cells: SeatMatrixCell[],
  fallbackFareInr: number
): number {
  const priceByLabel = new Map<string, number>();
  for (const c of cells) {
    if (c.cell_type === 'seat' && c.seat_label.trim()) {
      priceByLabel.set(
        c.seat_label.trim().toUpperCase(),
        Number.isFinite(c.price_inr) && c.price_inr >= 0
          ? c.price_inr
          : fallbackFareInr
      );
    }
  }
  return selectedSeatLabels.reduce((sum, label) => {
    const key = label.trim().toUpperCase();
    return sum + (priceByLabel.get(key) ?? fallbackFareInr);
  }, 0);
}

