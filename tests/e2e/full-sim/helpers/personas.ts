import { E2E_SUFFIX } from './env';

export type PersonaKey =
  | 'hubmgr'
  | 'mediator'
  | 'ownerFree'
  | 'ownerShop'
  | 'ownerRest'
  | 'ownerPrint'
  | 'ownerBooking'
  | 'ownerHotel'
  | 'ownerRealEstate'
  | 'ownerAllInOne'
  | 'ownerRejected'
  | 'ownerExpiry'
  | 'staffShop'
  | 'staffPrint'
  | 'driver'
  | 'advertiserSub'
  | 'advertiserPayPer'
  | 'civicRep'
  | 'custPrimary'
  | 'custReferred'
  | 'custVisit';

export interface PersonaDef {
  key: PersonaKey;
  local: string;
  fullName: string;
  /** Plan slug the persona must end up on (null = Default Free Tier / none). */
  planSlug: string | null;
  addonSlugs?: string[];
  /** Partner track this persona onboards through on /onboarding. */
  track?: 'business' | 'driver' | 'advertiser';
  /** Provision through the real /signup UI instead of the admin API. */
  uiSignup?: boolean;
  phone: string;
}

export const PERSONAS: PersonaDef[] = [
  { key: 'hubmgr', local: 'hubmgr', fullName: 'E2E Hub Manager', planSlug: null, phone: '9862000101' },
  { key: 'mediator', local: 'mediator', fullName: 'E2E Mediator', planSlug: null, phone: '9862000102' },
  { key: 'ownerFree', local: 'owner.free', fullName: 'E2E Owner Free', planSlug: null, track: 'business', phone: '9862000103' },
  { key: 'ownerShop', local: 'owner.shop', fullName: 'E2E Owner Shop', planSlug: 'shop_catalogue_starter', addonSlugs: ['addon_extra_storefront', 'addon_counter_pos'], track: 'business', phone: '9862000104' },
  { key: 'ownerRest', local: 'owner.rest', fullName: 'E2E Owner Restaurant', planSlug: 'restaurant_starter', track: 'business', phone: '9862000105' },
  { key: 'ownerPrint', local: 'owner.print', fullName: 'E2E Owner Print', planSlug: 'print_digital_starter', track: 'business', phone: '9862000106' },
  { key: 'ownerBooking', local: 'owner.booking', fullName: 'E2E Owner Booking', planSlug: 'booking_starter', track: 'business', phone: '9862000107' },
  { key: 'ownerHotel', local: 'owner.hotel', fullName: 'E2E Owner Hotel', planSlug: 'hotel_stay_starter', track: 'business', phone: '9862000108' },
  { key: 'ownerRealEstate', local: 'owner.realestate', fullName: 'E2E Owner RealEstate', planSlug: 'agent_realestate_starter', addonSlugs: ['addon_property_pack_5'], track: 'business', phone: '9862000109' },
  { key: 'ownerAllInOne', local: 'owner.allinone', fullName: 'E2E Owner AllInOne', planSlug: 'merchant_all_in_one_starter', addonSlugs: ['addon_extra_staff_3'], track: 'business', phone: '9862000110' },
  { key: 'ownerRejected', local: 'owner.rejected', fullName: 'E2E Owner Rejected', planSlug: null, track: 'business', phone: '9862000111' },
  { key: 'ownerExpiry', local: 'owner.expiry', fullName: 'E2E Owner Expiry', planSlug: 'shop_catalogue_starter', track: 'business', phone: '9862000112' },
  { key: 'staffShop', local: 'staff.shop', fullName: 'E2E Staff Shop', planSlug: null, phone: '9862000113' },
  { key: 'staffPrint', local: 'staff.print', fullName: 'E2E Staff Print', planSlug: null, phone: '9862000114' },
  { key: 'driver', local: 'driver', fullName: 'E2E Driver', planSlug: null, track: 'driver', phone: '9862000115' },
  { key: 'advertiserSub', local: 'advertiser.sub', fullName: 'E2E Advertiser Sub', planSlug: 'advertiser_bulletin_starter', track: 'advertiser', phone: '9862000116' },
  { key: 'advertiserPayPer', local: 'advertiser.payper', fullName: 'E2E Advertiser PayPer', planSlug: null, track: 'advertiser', phone: '9862000117' },
  { key: 'civicRep', local: 'civicrep', fullName: 'E2E Civic Rep', planSlug: null, phone: '9862000118' },
  { key: 'custPrimary', local: 'cust.primary', fullName: 'E2E Customer Primary', planSlug: null, phone: '9862000119' },
  { key: 'custReferred', local: 'cust.referred', fullName: 'E2E Customer Referred', planSlug: null, uiSignup: true, phone: '9862000120' },
  { key: 'custVisit', local: 'cust.visit', fullName: 'E2E Customer Visit', planSlug: null, phone: '9862000121' },
];

export const emailOf = (p: PersonaDef | PersonaKey) =>
  `${typeof p === 'string' ? PERSONAS.find((x) => x.key === p)!.local : p.local}${E2E_SUFFIX}`;
export const persona = (k: PersonaKey) => PERSONAS.find((p) => p.key === k)!;
export const isE2eEmail = (email: string | null | undefined) =>
  !!email && email.toLowerCase().endsWith(E2E_SUFFIX);
