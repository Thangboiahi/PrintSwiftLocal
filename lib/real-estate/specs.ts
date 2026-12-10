/**
 * DD oodle — v40r: Extended Real Estate spec contracts (Road & Access, Terrain/Legal/Utilities,
 * Rental/PG) shared by PropertyEditorModal, cards, summary, detail page and moderation.
 * Pure + client-safe.
 */

import type {
  ListingRealEstateProfile,
  RealEstateDealType,
  RealEstatePropertyType,
} from '@/lib/real-estate/types';

export interface RealEstateExtendedSpecs {
  mainRoadName: string;
  mainRoadDistanceM: number | null;
  approachRoadWidthFt: number | null;
  approachRoadSurface: string;
  roadFrontageFt: number | null;
  isCornerPlot: boolean;
  terrainType: string;
  hasRetainingWall: boolean;
  boundaryDemarcation: string;
  facingDirection: string;
  villageAuthorityNoc: string;
  possessionStatus: string;
  landUseZone: string;
  waterSource: string;
  electricityConnected: boolean;
  floorNumber: number | null;
  totalFloors: number | null;
  preferredTenants: string;
  hasIndependentMeter: boolean;
  hasAttachedBath: boolean;
  hasBalcony: boolean;
  petsAllowed: boolean;
  availableFromDate: string;
}

export const EMPTY_EXTENDED_SPECS: RealEstateExtendedSpecs = {
  mainRoadName: '',
  mainRoadDistanceM: null,
  approachRoadWidthFt: null,
  approachRoadSurface: '',
  roadFrontageFt: null,
  isCornerPlot: false,
  terrainType: '',
  hasRetainingWall: false,
  boundaryDemarcation: '',
  facingDirection: '',
  villageAuthorityNoc: '',
  possessionStatus: '',
  landUseZone: '',
  waterSource: '',
  electricityConnected: true,
  floorNumber: null,
  totalFloors: null,
  preferredTenants: '',
  hasIndependentMeter: false,
  hasAttachedBath: false,
  hasBalcony: false,
  petsAllowed: false,
  availableFromDate: '',
};

export const ROAD_SURFACE_LABELS: Record<string, string> = {
  pucca_blacktop: 'Pucca (Blacktop)',
  concrete: 'Concrete / PCC',
  gravel: 'Gravel / WBM',
  kutcha: 'Kutcha (Mud)',
  footpath_steps: 'Footpath / Steps',
};
export const ROAD_SURFACE_SHORT: Record<string, string> = {
  pucca_blacktop: 'Pucca',
  concrete: 'Concrete',
  gravel: 'Gravel',
  kutcha: 'Kutcha',
  footpath_steps: 'Footpath',
};
export const TERRAIN_LABELS: Record<string, string> = {
  flat: 'Flat / Level',
  gentle_slope: 'Gentle Slope',
  steep_slope: 'Steep Hillside',
  terraced: 'Terraced / Cut',
  low_lying: 'Low-lying (Paddy side)',
};
export const DEMARCATION_LABELS: Record<string, string> = {
  pillars: 'Survey Pillars',
  fenced: 'Fenced',
  walled: 'Compound Wall',
  none: 'Not Demarcated',
};
export const FACING_LABELS: Record<string, string> = {
  north: 'North',
  north_east: 'North-East',
  east: 'East',
  south_east: 'South-East',
  south: 'South',
  south_west: 'South-West',
  west: 'West',
  north_west: 'North-West',
};
export const VA_NOC_LABELS: Record<string, string> = {
  obtained: 'NOC Obtained',
  applied: 'NOC Applied',
  not_required: 'Not Required',
  not_obtained: 'Not Obtained',
};
export const POSSESSION_LABELS: Record<string, string> = {
  immediate: 'Immediate',
  within_3_months: 'Within 3 Months',
  under_construction: 'Under Construction',
};
export const LAND_USE_LABELS: Record<string, string> = {
  residential: 'Residential',
  commercial: 'Commercial',
  mixed: 'Mixed Use',
  agricultural: 'Agricultural',
};
export const WATER_SOURCE_LABELS: Record<string, string> = {
  phed_pipeline: 'PHED Pipeline',
  spring_line: 'Spring Line',
  borewell: 'Borewell',
  rainwater: 'Rainwater Harvest',
  shared_tank: 'Shared Tank',
};
export const PREFERRED_TENANT_LABELS: Record<string, string> = {
  family: 'Family',
  working_professionals: 'Working Professionals',
  students: 'Students',
  bachelor_male: 'Bachelors (Male)',
  bachelor_female: 'Bachelors (Female)',
  anyone: 'Anyone',
};

export function toSelectOptions(map: Record<string, string>) {
  return Object.entries(map).map(([value, label]) => ({ value, label }));
}

/** Property types that physically own land (show land/polygon/terrain fields). */
export function propertyTypeHasLand(propertyType: RealEstatePropertyType): boolean {
  return propertyType === 'plot_land' || propertyType === 'house';
}

export function showsTerrainLegalBlock(propertyType: RealEstatePropertyType): boolean {
  return propertyType === 'plot_land' || propertyType === 'house';
}

export function showsRentalBlock(dealType: RealEstateDealType): boolean {
  return dealType === 'rent' || dealType === 'lease' || dealType === 'pg_hostel';
}

export function showsRoadBlock(): boolean {
  return true;
}

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function extendedSpecsFromProfile(
  row: Partial<ListingRealEstateProfile> | Record<string, unknown> | null | undefined
): RealEstateExtendedSpecs {
  if (!row) return { ...EMPTY_EXTENDED_SPECS };
  const r = row as Record<string, unknown>;
  return {
    mainRoadName: str(r.main_road_name),
    mainRoadDistanceM: numOrNull(r.main_road_distance_m),
    approachRoadWidthFt: numOrNull(r.approach_road_width_ft),
    approachRoadSurface: str(r.approach_road_surface),
    roadFrontageFt: numOrNull(r.road_frontage_ft),
    isCornerPlot: r.is_corner_plot === true,
    terrainType: str(r.terrain_type),
    hasRetainingWall: r.has_retaining_wall === true,
    boundaryDemarcation: str(r.boundary_demarcation),
    facingDirection: str(r.facing_direction),
    villageAuthorityNoc: str(r.village_authority_noc),
    possessionStatus: str(r.possession_status),
    landUseZone: str(r.land_use_zone),
    waterSource: str(r.water_source),
    electricityConnected: r.electricity_connected !== false,
    floorNumber: numOrNull(r.floor_number),
    totalFloors: numOrNull(r.total_floors),
    preferredTenants: str(r.preferred_tenants),
    hasIndependentMeter: r.has_independent_meter === true,
    hasAttachedBath: r.has_attached_bath === true,
    hasBalcony: r.has_balcony === true,
    petsAllowed: r.pets_allowed === true,
    availableFromDate: str(r.available_from_date).slice(0, 10),
  };
}

/**
 * Column payload for `listing_real_estate_profiles`. Blocks hidden for the chosen
 * property/deal type are written as NULL/false so stale values never leak publicly.
 */
export function extendedSpecsToColumns(
  specs: RealEstateExtendedSpecs,
  propertyType: RealEstatePropertyType,
  dealType: RealEstateDealType
): Record<string, unknown> {
  const terrain = showsTerrainLegalBlock(propertyType);
  const rental = showsRentalBlock(dealType);
  const trimOrNull = (v: string) => (v.trim() ? v.trim() : null);
  const intOrNull = (v: number | null) =>
    v === null || !Number.isFinite(v) ? null : Math.max(0, Math.round(v));
  const decOrNull = (v: number | null) =>
    v === null || !Number.isFinite(v) ? null : Math.max(0, Math.round(v * 10) / 10);
  return {
    main_road_name: trimOrNull(specs.mainRoadName),
    main_road_distance_m: intOrNull(specs.mainRoadDistanceM),
    approach_road_width_ft: decOrNull(specs.approachRoadWidthFt),
    approach_road_surface: trimOrNull(specs.approachRoadSurface),
    road_frontage_ft: decOrNull(specs.roadFrontageFt),
    is_corner_plot: specs.isCornerPlot,
    terrain_type: terrain ? trimOrNull(specs.terrainType) : null,
    has_retaining_wall: terrain ? specs.hasRetainingWall : false,
    boundary_demarcation: terrain ? trimOrNull(specs.boundaryDemarcation) : null,
    facing_direction: trimOrNull(specs.facingDirection),
    village_authority_noc: terrain ? trimOrNull(specs.villageAuthorityNoc) : null,
    possession_status: trimOrNull(specs.possessionStatus),
    land_use_zone: terrain ? trimOrNull(specs.landUseZone) : null,
    water_source: trimOrNull(specs.waterSource),
    electricity_connected: specs.electricityConnected,
    floor_number: rental ? intOrNull(specs.floorNumber) : null,
    total_floors: rental ? intOrNull(specs.totalFloors) : null,
    preferred_tenants: rental ? trimOrNull(specs.preferredTenants) : null,
    has_independent_meter: rental ? specs.hasIndependentMeter : false,
    has_attached_bath: rental ? specs.hasAttachedBath : false,
    has_balcony: rental ? specs.hasBalcony : false,
    pets_allowed: rental ? specs.petsAllowed : false,
    available_from_date: rental && specs.availableFromDate ? specs.availableFromDate : null,
  };
}

export function formatMeters(m: number | null | undefined, approximate = false): string {
  if (m === null || m === undefined || !Number.isFinite(m)) return '';
  const prefix = approximate ? '~' : '';
  if (m <= 0) return 'On road';
  if (m < 1000) return `${prefix}${Math.round(m)} m`;
  const km = m / 1000;
  return `${prefix}${km >= 10 ? km.toFixed(0) : km.toFixed(1)} km`;
}

/** Compact road pill: `Main Rd 120m · 14ft Pucca` / `On Tedim Rd · Frontage 22ft`. */
export function formatRoadPill(
  row: Partial<ListingRealEstateProfile> | null | undefined
): string | null {
  if (!row) return null;
  const parts: string[] = [];
  const dist = row.main_road_distance_m;
  const roadShort = (row.main_road_name || 'Main Rd')
    .replace(/\bRoad\b/i, 'Rd')
    .trim();
  if (typeof dist === 'number' && Number.isFinite(dist)) {
    parts.push(dist <= 0 ? `On ${roadShort}` : `${roadShort} ${formatMeters(dist).replace(' ', '')}`);
  }
  const width = row.approach_road_width_ft;
  const surface = row.approach_road_surface
    ? ROAD_SURFACE_SHORT[row.approach_road_surface] || ''
    : '';
  if (typeof width === 'number' && width > 0) {
    parts.push(`${Number(width)}ft${surface ? ` ${surface}` : ''}`);
  } else if (surface) {
    parts.push(surface);
  }
  return parts.length ? parts.join(' · ') : null;
}

/** Auto `₹/sq.ft` for sale listings. */
export function formatPricePerSqft(
  priceInr: number | null | undefined,
  areaSqft: number | null | undefined,
  dealType: string | null | undefined
): string | null {
  if (dealType !== 'sale') return null;
  const p = Number(priceInr);
  const a = Number(areaSqft);
  if (!(p > 0) || !(a > 0)) return null;
  const per = p / a;
  if (!Number.isFinite(per) || per <= 0) return null;
  return `₹${Math.round(per).toLocaleString('en-IN')}/sq.ft`;
}

export function floorLabel(floor: number | null | undefined, total: number | null | undefined): string | null {
  if (floor === null || floor === undefined) return null;
  const f = floor === 0 ? 'Ground' : `Floor ${floor}`;
  return total ? `${f} of ${total}` : f;
}
