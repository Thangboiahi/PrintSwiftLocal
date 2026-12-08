/**
 * Human-readable display formatters for raw database enum slugs across
 * Admin, Partner Applications, Fleet, and Workspace tables.
 */

const VEHICLE_TYPE_LABELS: Record<string, string> = {
  two_wheeler: 'Two-Wheeler',
  '2_wheeler': 'Two-Wheeler',
  scooter: 'Two-Wheeler',
  scooty: 'Two-Wheeler',
  bike: 'Two-Wheeler',
  cycle_rickshaw: 'Cycle Rickshaw',
  e_rickshaw: 'E-Rickshaw',
  auto: 'E-Rickshaw',
  auto_rickshaw: 'E-Rickshaw',
  mini_van: 'Mini Van',
  minivan: 'Mini Van',
  van: 'Mini Van',
  pickup_truck: 'Pickup Truck',
  pickup: 'Pickup Truck',
  truck: 'Pickup Truck',
  bolero_pickup: 'Pickup Truck',
  bolero: 'Bolero / Utility',
  suv: 'SUV',
  sedan: 'Sedan',
  hatchback: 'Hatchback',
  car: 'Car',
  taxi: 'Taxi',
  bus: 'Bus',
  mini_bus: 'Mini Bus',
  tempo_traveller: 'Tempo Traveller',
  wingers: 'Winger',
  winger: 'Winger',
  sumo: 'Sumo / Cruiser',
};

const GENERAL_ENUM_LABELS: Record<string, string> = {
  // Listing verticals
  shop_catalogue: 'Local Shop',
  restaurant_food: 'Restaurant & Café',
  print_digital: 'Print & Digital',
  booking_venue: 'Bookable Venue',
  hotel_stay: 'Hotel & Stay',
  real_estate: 'Real Estate',
  public_civic: 'Public & Civic',
  vehicles_transport: 'Vehicles & Transport',
  general: 'General Directory',

  // Listing / verification statuses
  active: 'Active',
  published: 'Published',
  draft: 'Draft',
  submitted: 'Submitted',
  under_review: 'Under Review',
  pending: 'Pending',
  pending_verification: 'Pending Verification',
  changes_requested: 'Changes Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  archived: 'Archived',
  archived_by_owner: 'Archived by Owner',
  draining: 'Draining',

  // Verification badge states
  verified: 'Verified',
  verified_demo: 'Verified',
  unverified: 'Unverified',
  unverified_sample: 'Unverified',
  community_submitted: 'Community Submitted',

  // Partner tracks & roles
  business_owner: 'Business Owner',
  driver: 'Driver / Rider',
  advertiser: 'Advertiser',
  super_admin: 'Super Admin',
  hub_manager: 'Hub Manager',
  admin: 'Admin',
  owner: 'Owner',
  staff: 'Staff',
  visitor: 'Visitor',
};

function toTitleCaseFromSlug(raw: string): string {
  return raw
    .trim()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      const upper = word.toUpperCase();
      if (['KYC', 'UPI', 'POS', 'SUV', 'AC', 'LPG', 'ID', 'PDF', 'OTP'].includes(upper)) {
        return upper;
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function formatVehicleTypeLabel(
  raw: string | null | undefined,
  fallback = 'Vehicle'
): string {
  if (!raw || !raw.trim()) return fallback;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (VEHICLE_TYPE_LABELS[key]) {
    return VEHICLE_TYPE_LABELS[key];
  }
  return toTitleCaseFromSlug(raw);
}

export function formatDbEnumLabel(
  raw: string | null | undefined,
  fallback = '—'
): string {
  if (!raw || !raw.trim()) return fallback;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (GENERAL_ENUM_LABELS[key]) {
    return GENERAL_ENUM_LABELS[key];
  }
  if (VEHICLE_TYPE_LABELS[key]) {
    return VEHICLE_TYPE_LABELS[key];
  }
  return toTitleCaseFromSlug(raw);
}
