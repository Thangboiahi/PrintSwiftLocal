// =============================================================================
// Phase 72-A: Polymorphic Listing Verticals & Public/Government Civic Types
// =============================================================================

export const LISTING_VERTICALS = [
  'general',
  'print_digital',
  'booking_venue',
  'shop_catalogue',
  'real_estate',
  'restaurant_food',
  'hotel_stay',
  'public_civic',
] as const;

export type ListingVertical = (typeof LISTING_VERTICALS)[number];

export const CIVIC_DEPARTMENT_TYPES = [
  'emergency_medical',
  'police_fire',
  'government_office',
  'utility_power_water',
  'public_transport_hub',
  'community_religious',
  'education_public',
] as const;

export type CivicDepartmentType = (typeof CIVIC_DEPARTMENT_TYPES)[number];

export const CANONICAL_CIVIC_DEPARTMENT_KEYS = [
  'emergency_medical',
  'government_office',
  'police_fire',
  'education_public',
  'utility_power_water',
  'public_transport_hub',
  'bank_post',
  'religious_worship',
  'community_hall',
] as const;

export type CanonicalCivicDepartmentKey =
  (typeof CANONICAL_CIVIC_DEPARTMENT_KEYS)[number];

export interface CanonicalCivicDepartmentMeta {
  key: CanonicalCivicDepartmentKey;
  dbDepartmentType: CivicDepartmentType;
  label: string;
  shortLabel: string;
  categorySlug: string;
  subcategoryLabel: string;
}

export const CANONICAL_CIVIC_DEPARTMENT_META: Record<
  CanonicalCivicDepartmentKey,
  CanonicalCivicDepartmentMeta
> = {
  emergency_medical: {
    key: 'emergency_medical',
    dbDepartmentType: 'emergency_medical',
    label: 'Hospitals, Clinics & Emergency',
    shortLabel: 'Hospitals & Emergency',
    categorySlug: 'hospitals_emergency',
    subcategoryLabel: 'Hospitals & Emergency',
  },
  government_office: {
    key: 'government_office',
    dbDepartmentType: 'government_office',
    label: 'Government Offices & Secretariat',
    shortLabel: 'Government Offices',
    categorySlug: 'government_offices',
    subcategoryLabel: 'Government Offices',
  },
  police_fire: {
    key: 'police_fire',
    dbDepartmentType: 'police_fire',
    label: 'Police, Fire & Rescue',
    shortLabel: 'Police & Fire',
    categorySlug: 'police_fire',
    subcategoryLabel: 'Police & Fire',
  },
  education_public: {
    key: 'education_public',
    dbDepartmentType: 'education_public',
    label: 'Schools, Colleges & Institutions',
    shortLabel: 'Schools & Colleges',
    categorySlug: 'schools_colleges',
    subcategoryLabel: 'Schools & Colleges',
  },
  utility_power_water: {
    key: 'utility_power_water',
    dbDepartmentType: 'utility_power_water',
    label: 'Power, Water & Civic Utilities',
    shortLabel: 'Power, Water & Utilities',
    categorySlug: 'power_water_utilities',
    subcategoryLabel: 'Power, Water & Utilities',
  },
  public_transport_hub: {
    key: 'public_transport_hub',
    dbDepartmentType: 'public_transport_hub',
    label: 'Bus Stands & Public Transport',
    shortLabel: 'Public Transport & Stands',
    categorySlug: 'public_transport_stands',
    subcategoryLabel: 'Public Transport & Stands',
  },
  bank_post: {
    key: 'bank_post',
    dbDepartmentType: 'government_office',
    label: 'Banks, ATMs & Post Offices',
    shortLabel: 'Banks & Post Offices',
    categorySlug: 'banks_post_offices',
    subcategoryLabel: 'Banks & Post Offices',
  },
  religious_worship: {
    key: 'religious_worship',
    dbDepartmentType: 'community_religious',
    label: 'Churches & Places of Worship',
    shortLabel: 'Churches & Worship',
    categorySlug: 'churches_places_of_worship',
    subcategoryLabel: 'Churches & Places of Worship',
  },
  community_hall: {
    key: 'community_hall',
    dbDepartmentType: 'community_religious',
    label: 'Community Halls & Public Grounds',
    shortLabel: 'Community Halls & Grounds',
    categorySlug: 'community_halls_grounds',
    subcategoryLabel: 'Community Halls & Grounds',
  },
};

export function normalizeCivicDepartmentKey(
  raw: unknown
): CanonicalCivicDepartmentKey {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'public_education' || val === 'education_public') {
    return 'education_public';
  }
  if (val === 'public_transport' || val === 'public_transport_hub') {
    return 'public_transport_hub';
  }
  if (val === 'bank_post' || val === 'banks_post_offices') {
    return 'bank_post';
  }
  if (
    val === 'religious_worship' ||
    val === 'churches_places_of_worship' ||
    val === 'church' ||
    val === 'worship' ||
    val === 'place_of_worship'
  ) {
    return 'religious_worship';
  }
  if (
    val === 'community_hall' ||
    val === 'community_halls_grounds' ||
    val === 'community_religious' ||
    val === 'community' ||
    val === 'community_institutions'
  ) {
    return 'community_hall';
  }
  if (
    (CANONICAL_CIVIC_DEPARTMENT_KEYS as readonly string[]).includes(val)
  ) {
    return val as CanonicalCivicDepartmentKey;
  }
  return 'government_office';
}

export function toDbCivicDepartmentType(raw: unknown): CivicDepartmentType {
  const canonical = normalizeCivicDepartmentKey(raw);
  return CANONICAL_CIVIC_DEPARTMENT_META[canonical].dbDepartmentType;
}

const WORSHIP_KEYWORD_RE =
  /\b(church|chapel|temple|mosque|parish|worship|cathedral|synagogue|gurudwara|ebcc|baptist|presbyterian|pentecostal|catholic|shrine|mission)\b/i;

export function resolveCanonicalCivicDepartmentKey(
  dbDepartmentType: unknown,
  verticalSummary?: Record<string, unknown> | null,
  subcategory?: string | null,
  title?: string | null
): CanonicalCivicDepartmentKey {
  const summaryKey = verticalSummary?.civic_department_key;
  if (typeof summaryKey === 'string' && summaryKey.trim()) {
    return normalizeCivicDepartmentKey(summaryKey);
  }
  const subLower = String(subcategory || '').trim().toLowerCase();
  if (
    subLower.includes('bank') ||
    subLower.includes('post office') ||
    subLower.includes('atm')
  ) {
    return 'bank_post';
  }
  if (WORSHIP_KEYWORD_RE.test(subLower)) {
    return 'religious_worship';
  }
  if (
    subLower.includes('community hall') ||
    subLower.includes('public ground') ||
    subLower.includes('community centre') ||
    subLower.includes('community center')
  ) {
    return 'community_hall';
  }
  const dbDeptStr = String(dbDepartmentType || '').trim().toLowerCase();
  if (dbDeptStr === 'community_religious') {
    if (title && WORSHIP_KEYWORD_RE.test(title)) {
      return 'religious_worship';
    }
    return 'community_hall';
  }
  return normalizeCivicDepartmentKey(dbDepartmentType);
}

export const CIVIC_CORRECTION_ISSUE_TYPES = [
  'wrong_phone',
  'wrong_hours',
  'wrong_location',
  'outdated_checklist',
  'closed_relocated',
  'other',
] as const;

export type CivicCorrectionIssueType =
  (typeof CIVIC_CORRECTION_ISSUE_TYPES)[number];

export type CivicCorrectionStatus = 'pending' | 'approved' | 'rejected';

export interface PrintVerticalSummary {
  is_first_party_printswift?: boolean;
  is_accepting_orders?: boolean;
  turnaround_badge?: 'express_30m' | 'same_day' | 'next_day' | string;
  verified_capabilities?: Record<string, boolean>;
}

export interface CivicVerticalSummary {
  department_type?: CivicDepartmentType;
  civic_department_key?: CanonicalCivicDepartmentKey;
  is_24x7?: boolean;
  primary_phone?: string | null;
  helpline_count?: number;
  checklist_count?: number;
  has_active_alert?: boolean;
  source_attribution?: string | null;
}

export interface BookingVerticalSummary {
  resource_count?: number;
  min_rate_inr?: number | null;
  primary_unit?: string | null;
  is_accepting_bookings?: boolean;
  top_amenities?: string[];
  stay_type?: string | null;
}

export type VerticalSummary = PrintVerticalSummary &
  CivicVerticalSummary &
  BookingVerticalSummary &
  Record<string, unknown>;

export interface CivicHelpline {
  label: string;
  phone: string;
  is_emergency?: boolean;
  whatsapp?: boolean;
}

export interface CivicDocumentChecklist {
  service_title: string;
  required_docs: string[];
  fee_note?: string | null;
  processing_time?: string | null;
}

export interface CivicAuthorizedPublisherSummary {
  id: string;
  full_name: string | null;
  username: string | null;
  phone: string | null;
  avatar_url?: string | null;
}

export interface ListingCivicProfile {
  listing_id: string;
  hub_id: string;
  department_type: CivicDepartmentType;
  is_24x7: boolean;
  office_hours_text: string | null;
  helplines: CivicHelpline[];
  document_checklists: CivicDocumentChecklist[];
  important_notes: string | null;
  live_civic_alert: string | null;
  live_civic_alert_expires_at: string | null;
  official_website: string | null;
  show_nearby_print_helper: boolean;
  last_verified_at: string | null;
  last_verified_by: string | null;
  authorized_publisher_ids?: string[] | null;
  authorized_publishers?: CivicAuthorizedPublisherSummary[];
  created_at?: string;
  updated_at?: string;
}

export interface CivicCorrectionReport {
  id: string;
  hub_id: string;
  listing_id: string;
  reporter_id: string | null;
  reporter_contact: string | null;
  issue_type: CivicCorrectionIssueType;
  suggested_correction: string;
  status: CivicCorrectionStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  reviewer_note: string | null;
  created_at: string;
  listing_title?: string | null;
}

/**
 * Determines whether a listing vertical opens a dedicated `/listing/[id]` detail page.
 * Public & Government (`public_civic`) records terminate cleanly at the Map Summary Modal.
 */
export function hasDedicatedDetailRoute(vertical: ListingVertical): boolean {
  return vertical !== 'public_civic';
}

export function isValidListingVertical(val: unknown): val is ListingVertical {
  return (
    typeof val === 'string' &&
    (LISTING_VERTICALS as readonly string[]).includes(val)
  );
}

export function isValidCivicDepartmentType(
  val: unknown
): val is CivicDepartmentType {
  return (
    typeof val === 'string' &&
    (CIVIC_DEPARTMENT_TYPES as readonly string[]).includes(val)
  );
}

export function isValidCivicIssueType(
  val: unknown
): val is CivicCorrectionIssueType {
  return (
    typeof val === 'string' &&
    (CIVIC_CORRECTION_ISSUE_TYPES as readonly string[]).includes(val)
  );
}
