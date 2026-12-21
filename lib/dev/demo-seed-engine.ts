/**
 * DD oodle — Sprint v40-I3 Complete 21-Persona Demo Seed Engine
 *
 * Shared server-only module invoked by BOTH:
 *   1. POST /api/dev/seed-test-accounts (Next.js App Router API)
 *   2. node scripts/reseed-v40-complete-demo.mjs (local CLI runner via Node 22 strip-types)
 *
 * Strict Guardrails:
 *   - Uses zero path-alias imports so Node.js can import this module directly.
 *   - Single unified password source: `process.env.SIM_PASSWORD || 'LamkaSim#2026!'`.
 *   - Strictly manages ONLY `@sim.ddoodle.in` demo accounts — NEVER touches real personal accounts.
 *   - 100% idempotent upsert / lookup-by-title-or-key logic (safe to re-run repeatedly).
 */

import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface DemoPersonaRecord {
  id: string;
  roleBadge: string;
  name: string;
  email: string;
  group: string;
  summary: string;
}

export interface V40SeedPersonaSpec extends DemoPersonaRecord {
  fullName: string;
  phone: string;
  locality: string;
  dbRole: 'visitor' | 'owner' | 'advertiser' | 'driver' | 'mediator' | 'hub_manager';
  kycTrack?: 'business_owner' | 'advertiser' | 'driver';
  businessName?: string;
  businessVertical?: string;
  basePlanSlug?: string;
  baseDurationDays?: 30 | 90 | 360;
  addonPlanSlug?: string;
  addonStackQty?: number;
  driverVehicleSlug?: 'cycle_rickshaw' | 'two_wheeler' | 'e_rickshaw' | 'mini_van' | 'pickup_truck';
  driverVehicleLabel?: string;
  driverVehicleRegNo?: string;
  driverLicenseNo?: string;
}

export interface V40SeedResult {
  ok: boolean;
  seededAt: string;
  hubId: string;
  hubSlug: string;
  personasCount: number;
  personas: Record<
    string,
    {
      id: string;
      email: string;
      fullName: string;
      role: string;
      roleBadge: string;
      group: string;
      basePlanSlug?: string;
      addonPlanSlug?: string;
    }
  >;
  listings: Record<
    string,
    {
      id: string;
      title: string;
      vertical: string;
      ownerEmail: string;
    }
  >;
  subscriptions: Array<{
    email: string;
    planSlug: string;
    durationDays: number;
    subscriptionId: string;
    parentSubscriptionId?: string | null;
  }>;
  bulletins: Array<{
    id: string;
    title: string;
    hasYoutube: boolean;
  }>;
  staffDelegations: Array<{
    id: string;
    staffEmail: string;
    listingTitle: string;
  }>;
  drivers: Array<{
    email: string;
    vehicleType: string;
    regNo: string;
    driverId: string;
  }>;
  warnings: string[];
}

export const SIM_DOMAIN = '@sim.ddoodle.in';

const SAMPLE_YT = {
  allInOne: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  shopListing: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  shopProduct: 'https://www.youtube.com/watch?v=YE7VzlLtp-4',
  turf: 'https://www.youtube.com/watch?v=EngW7tLk6R8',
  cafeListing: 'https://www.youtube.com/watch?v=LXb3EKWsInQ',
  cafeDish: 'https://www.youtube.com/watch?v=ysz5S6PUM-U',
  print: 'https://www.youtube.com/watch?v=ScMzIvxBSi4',
  hotel: 'https://www.youtube.com/watch?v=tgbNymZ7vqY',
  realEstate: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
  bulletinVideoId: 'aqz-KE-bpKQ',
};

export const V40_PERSONA_SPECS: readonly V40SeedPersonaSpec[] = [
  // ── 3 Visitors ──────────────────────────────────────────────────────────────
  {
    id: 'visitor_lamka',
    roleBadge: 'Visitor',
    name: 'Lalnunpuia (Lamka)',
    fullName: 'Lalnunpuia Hanghal',
    email: 'visitor.lamka@sim.ddoodle.in',
    phone: '+919862100001',
    locality: 'Central Lamka',
    group: 'Visitors',
    dbRole: 'visitor',
    summary: 'Central Lamka customer · browse, order, book & Pick N Drop',
  },
  {
    id: 'visitor_tuibong',
    roleBadge: 'Visitor',
    name: 'Nemneihkim (Tuibong)',
    fullName: 'Nemneihkim Zou',
    email: 'visitor.tuibong@sim.ddoodle.in',
    phone: '+919862100002',
    locality: 'Tuibong',
    group: 'Visitors',
    dbRole: 'visitor',
    summary: 'Tuibong resident · food ordering, print jobs & turf bookings',
  },
  {
    id: 'visitor_rengkai',
    roleBadge: 'Visitor',
    name: 'Thangminlen (Rengkai)',
    fullName: 'Thangminlen Kipgen',
    email: 'visitor.rengkai@sim.ddoodle.in',
    phone: '+919862100003',
    locality: 'Rengkai',
    group: 'Visitors',
    dbRole: 'visitor',
    summary: 'Rengkai resident · property enquiries, bus tickets & bulletins',
  },

  // ── 8 Listing Owners (1:1 across every plan tier + add-on combo) ────────────
  {
    id: 'owner_allinone',
    roleBadge: 'Owner (All-in-One)',
    name: 'Lamka Hub Mart & Print',
    fullName: 'Pauzuan Ngaihte',
    email: 'owner.allinone@sim.ddoodle.in',
    phone: '+919862100005',
    locality: 'Central Lamka',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Lamka Hub Mart & Print',
    businessVertical: 'shop_catalogue',
    basePlanSlug: 'merchant_all_in_one_starter',
    baseDurationDays: 360,
    summary: 'Annual All-in-One · Shop + Print + Counter POS + YouTube showcase',
  },
  {
    id: 'owner_shop',
    roleBadge: 'Owner (Shop + POS Add-On)',
    name: 'Dorcas Mart',
    fullName: 'Lianthang Hanghal',
    email: 'owner.shop@sim.ddoodle.in',
    phone: '+919862100006',
    locality: 'Dorcas Veng',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Dorcas Mart & Essentials',
    businessVertical: 'shop_catalogue',
    basePlanSlug: 'shop_catalogue_starter',
    baseDurationDays: 30,
    addonPlanSlug: 'addon_counter_pos',
    addonStackQty: 1,
    summary: 'Shop Starter (30d) + Counter POS Add-On · 4 SKUs + YouTube embeds',
  },
  {
    id: 'owner_booking',
    roleBadge: 'Owner (Booking + Storefront Add-On)',
    name: 'Elim Turf & Express Bus',
    fullName: 'Khamthianmung Gangte',
    email: 'owner.booking@sim.ddoodle.in',
    phone: '+919862100007',
    locality: 'New Lamka',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Elim Arena 7-a-Side Turf',
    businessVertical: 'booking_venue',
    basePlanSlug: 'booking_starter',
    baseDurationDays: 90,
    addonPlanSlug: 'addon_extra_storefront',
    addonStackQty: 1,
    summary: 'Booking Starter (90d) + +1 Storefront · Turf slots + Bus 2D seat matrix',
  },
  {
    id: 'owner_restaurant',
    roleBadge: 'Owner (Restaurant + Staff Add-On)',
    name: 'Zion Hill Café',
    fullName: 'Niangthianhoih Guite',
    email: 'owner.restaurant@sim.ddoodle.in',
    phone: '+919862100008',
    locality: 'Zion Veng',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Zion Hill Café & Kitchen',
    businessVertical: 'restaurant_food',
    basePlanSlug: 'restaurant_starter',
    baseDurationDays: 30,
    addonPlanSlug: 'addon_extra_staff_3',
    addonStackQty: 1,
    summary: 'Restaurant Starter (30d) + +3 Staff · 4 dishes, table booking & YouTube',
  },
  {
    id: 'owner_print',
    roleBadge: 'Owner (Print)',
    name: 'Lamka QuickPrint',
    fullName: 'Siamkhanthang Guite',
    email: 'owner.print@sim.ddoodle.in',
    phone: '+919862100009',
    locality: 'Tedim Road',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Lamka QuickPrint & Bindery',
    businessVertical: 'print_digital',
    basePlanSlug: 'print_digital_starter',
    baseDurationDays: 30,
    summary: 'Print Starter (30d) · rate card, Pick N Drop dispatch & YouTube',
  },
  {
    id: 'owner_hotel',
    roleBadge: 'Owner (Hotel)',
    name: 'Hillcrest Homestay',
    fullName: 'Ginkhanpau Tonsing',
    email: 'owner.hotel@sim.ddoodle.in',
    phone: '+919862100010',
    locality: 'Hill Town',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Hillcrest Homestay & Lodge',
    businessVertical: 'hotel_stay',
    basePlanSlug: 'hotel_stay_starter',
    baseDurationDays: 90,
    summary: 'Hotels Starter (90d) · 2 nightly room types & YouTube room tour',
  },
  {
    id: 'owner_realestate',
    roleBadge: 'Owner (Real Estate +5 Slots)',
    name: 'Bible Hill Realty',
    fullName: 'Vungthianching Mate',
    email: 'owner.realestate@sim.ddoodle.in',
    phone: '+919862100011',
    locality: 'Bible Hill',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Bible Hill Patta Realty',
    businessVertical: 'real_estate',
    basePlanSlug: 'agent_realestate_starter',
    baseDurationDays: 360,
    addonPlanSlug: 'addon_property_pack_5',
    addonStackQty: 1,
    summary: 'Agent Starter (360d) + +5 Slots (10 total) · Sale Patta polygon + Rent house',
  },
  {
    id: 'owner_free',
    roleBadge: 'Owner (Free Tier)',
    name: 'Mission Road Tailors',
    fullName: 'Chingboi Vaiphei',
    email: 'owner.free@sim.ddoodle.in',
    phone: '+919862100004',
    locality: 'Mission Road',
    group: 'Business Owners',
    dbRole: 'owner',
    kycTrack: 'business_owner',
    businessName: 'Mission Road Tailors & Alterations',
    businessVertical: 'general',
    basePlanSlug: 'default-free-tier',
    baseDurationDays: 30,
    summary: 'Default Free Tier · enquiry-only storefront (1 photo) for upgrade flows',
  },

  // ── 1 Bulletin Advertiser ───────────────────────────────────────────────────
  {
    id: 'advertiser_bulletin',
    roleBadge: 'Advertiser',
    name: 'Lamka Youth & Events',
    fullName: 'Lamka Youth & Events Desk',
    email: 'advertiser.bulletin@sim.ddoodle.in',
    phone: '+919862100012',
    locality: 'Central Lamka',
    group: 'Advertiser & Staff',
    dbRole: 'advertiser',
    kycTrack: 'advertiser',
    businessName: 'Lamka Youth & Events Desk',
    basePlanSlug: 'advertiser_bulletin_starter',
    baseDurationDays: 30,
    summary: 'Bulletin Starter (30d) · 2 published community notices (1 with YouTube)',
  },

  // ── 2 Delegated Staff ───────────────────────────────────────────────────────
  {
    id: 'staff_shop',
    roleBadge: 'Staff',
    name: 'Dorcas Mart Cashier',
    fullName: 'Muanlal Zou (Shop Cashier)',
    email: 'staff.shop@sim.ddoodle.in',
    phone: '+919862100013',
    locality: 'Dorcas Veng',
    group: 'Advertiser & Staff',
    dbRole: 'visitor',
    summary: 'Delegated staff on Dorcas Mart · POS, Orders & Catalogue/Stock',
  },
  {
    id: 'staff_cafe',
    roleBadge: 'Staff',
    name: 'Zion Café Kitchen',
    fullName: 'Kimneihching Mate (Café Kitchen & Desk)',
    email: 'staff.cafe@sim.ddoodle.in',
    phone: '+919862100014',
    locality: 'Zion Veng',
    group: 'Advertiser & Staff',
    dbRole: 'visitor',
    summary: 'Delegated staff on Zion Hill Café · Kitchen/Orders, Bookings & Enquiries',
  },

  // ── 5 Pick N Drop Drivers (1 per Fleet Vehicle Type) ────────────────────────
  {
    id: 'driver_rickshaw',
    roleBadge: 'Driver (Cycle Rickshaw)',
    name: 'Thangkhansiam',
    fullName: 'Thangkhansiam (Cycle Rickshaw)',
    email: 'driver.rickshaw@sim.ddoodle.in',
    phone: '+919862100015',
    locality: 'New Bazar',
    group: 'Pick N Drop Drivers',
    dbRole: 'driver',
    kycTrack: 'driver',
    driverVehicleSlug: 'cycle_rickshaw',
    driverVehicleLabel: 'Cycle Rickshaw',
    driverVehicleRegNo: 'MN-02-CR-101',
    driverLicenseNo: 'MN02-CR-2026-101',
    summary: 'Verified online Cycle Rickshaw rider · parcels & LPG cylinder runs',
  },
  {
    id: 'driver_scooty',
    roleBadge: 'Driver (Scooty)',
    name: 'Hauzalian',
    fullName: 'Hauzalian (Scooty / 2-Wheeler)',
    email: 'driver.scooty@sim.ddoodle.in',
    phone: '+919862100016',
    locality: 'Central Lamka',
    group: 'Pick N Drop Drivers',
    dbRole: 'driver',
    kycTrack: 'driver',
    driverVehicleSlug: 'two_wheeler',
    driverVehicleLabel: 'Scooty / 2-Wheeler',
    driverVehicleRegNo: 'MN-02-TW-202',
    driverLicenseNo: 'MN02-TW-2026-202',
    summary: 'Verified online Scooty / 2-Wheeler rider · fast parcel & pillion trips',
  },
  {
    id: 'driver_auto',
    roleBadge: 'Driver (Auto)',
    name: 'Pauminthang',
    fullName: 'Pauminthang (E-Rickshaw / Auto)',
    email: 'driver.auto@sim.ddoodle.in',
    phone: '+919862100017',
    locality: 'Tuibong',
    group: 'Pick N Drop Drivers',
    dbRole: 'driver',
    kycTrack: 'driver',
    driverVehicleSlug: 'e_rickshaw',
    driverVehicleLabel: 'E-Rickshaw / Auto',
    driverVehicleRegNo: 'MN-02-ER-303',
    driverLicenseNo: 'MN02-ER-2026-303',
    summary: 'Verified online E-Rickshaw / Auto driver · medium cargo & passenger rides',
  },
  {
    id: 'driver_van',
    roleBadge: 'Driver (Mini Van)',
    name: 'Khupkhanlian',
    fullName: 'Khupkhanlian (Mini Van / Alto)',
    email: 'driver.van@sim.ddoodle.in',
    phone: '+919862100018',
    locality: 'Rengkai',
    group: 'Pick N Drop Drivers',
    dbRole: 'driver',
    kycTrack: 'driver',
    driverVehicleSlug: 'mini_van',
    driverVehicleLabel: 'Mini Van / Alto',
    driverVehicleRegNo: 'MN-02-MV-404',
    driverLicenseNo: 'MN02-MV-2026-404',
    summary: 'Verified online Mini Van / Alto driver · family rides & bulky boxes',
  },
  {
    id: 'driver_bolero',
    roleBadge: 'Driver (Bolero)',
    name: 'Zothanmawia',
    fullName: 'Zothanmawia (Pickup / Bolero)',
    email: 'driver.bolero@sim.ddoodle.in',
    phone: '+919862100019',
    locality: 'Hill Town',
    group: 'Pick N Drop Drivers',
    dbRole: 'driver',
    kycTrack: 'driver',
    driverVehicleSlug: 'pickup_truck',
    driverVehicleLabel: 'Pickup / Bolero',
    driverVehicleRegNo: 'MN-02-PT-505',
    driverLicenseNo: 'MN02-PT-2026-505',
    summary: 'Verified online Pickup / Bolero driver · heavy freight & hardware hauls',
  },

  // ── 2 Internal Ops Users (Scoped to Lamka Hub) ──────────────────────────────
  {
    id: 'mediator_lamka',
    roleBadge: 'Mediator',
    name: 'Lamka',
    fullName: 'Kham Suan (Dispatch Mediator)',
    email: 'mediator.lamka@sim.ddoodle.in',
    phone: '+919862100020',
    locality: 'Central Lamka',
    group: 'Hub & Ops',
    dbRole: 'mediator',
    summary: 'Lamka Hub dispatch coordinator & Protected UPI verification desk',
  },
  {
    id: 'hubmanager_lamka',
    roleBadge: 'Hub Manager',
    name: 'Lamka',
    fullName: 'Chingthiankim (Lamka Hub Manager)',
    email: 'hubmanager.lamka@sim.ddoodle.in',
    phone: '+919862100021',
    locality: 'Central Lamka',
    group: 'Hub & Ops',
    dbRole: 'hub_manager',
    summary: 'Scoped Lamka Hub Manager · partner approvals, rates & hub governance',
  },
];

export const V40_DEMO_PERSONAS: DemoPersonaRecord[] = V40_PERSONA_SPECS.map((spec) => ({
  id: spec.id,
  roleBadge: spec.roleBadge,
  name: spec.name,
  email: spec.email,
  group: spec.group,
  summary: spec.summary,
}));

export function normalizeEnvString(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function resolveSimPassword(): string {
  return normalizeEnvString(process.env.SIM_PASSWORD) || 'LamkaSim#2026!';
}

export function classifySupabaseAdminKey(
  key: string
): 'jwt' | 'sb_secret' | 'sb_publishable' | 'placeholder' | 'unknown' {
  if (!key || /^your[-_]|^MY_/i.test(key)) return 'placeholder';
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  if (key.startsWith('sb_publishable_')) return 'sb_publishable';
  if (key.split('.').length === 3 && key.startsWith('eyJ')) return 'jwt';
  return 'unknown';
}

export function decodeJwtRole(jwt: string): string | null {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

export function createSupabaseAdminClientForSeed(
  supabaseUrl: string,
  serviceRoleKey: string
): SupabaseClient {
  const keyKind = classifySupabaseAdminKey(serviceRoleKey);
  const adminFetch: typeof fetch =
    keyKind === 'sb_secret'
      ? (input, init) => {
          const headers = new Headers(init?.headers);
          const authHeader = headers.get('authorization');
          if (authHeader && authHeader.trim() === `Bearer ${serviceRoleKey}`) {
            headers.delete('authorization');
          }
          headers.set('apikey', serviceRoleKey);
          return fetch(input, { ...init, headers });
        }
      : fetch;

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      fetch: adminFetch,
    },
  });
}

function assertSimEmail(email: string): void {
  if (!email.toLowerCase().endsWith(SIM_DOMAIN)) {
    throw new Error(`Refusing to mutate non-simulation account: ${email}`);
  }
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

function tomorrowDateStr(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function buildBusSeatMatrix(): Array<{
  row: number;
  col: number;
  cell_type: 'seat' | 'pathway' | 'driver';
  seat_label: string;
  price_inr: number;
}> {
  const cells: Array<{
    row: number;
    col: number;
    cell_type: 'seat' | 'pathway' | 'driver';
    seat_label: string;
    price_inr: number;
  }> = [];
  for (let c = 0; c < 4; c += 1) {
    cells.push({ row: 0, col: c, cell_type: 'pathway', seat_label: '', price_inr: 0 });
  }
  cells.push({ row: 0, col: 4, cell_type: 'driver', seat_label: 'Driver', price_inr: 0 });
  for (let r = 1; r <= 3; r += 1) {
    const letters = ['A', 'B', null, 'C', 'D'];
    letters.forEach((letter, c) => {
      if (!letter) {
        cells.push({ row: r, col: c, cell_type: 'pathway', seat_label: '', price_inr: 0 });
        return;
      }
      const isFrontOrWindow = r === 1 || letter === 'A' || letter === 'D';
      cells.push({
        row: r,
        col: c,
        cell_type: 'seat',
        seat_label: `${r}${letter}`,
        price_inr: isFrontOrWindow ? 450 : 350,
      });
    });
  }
  return cells;
}

const FLEET_VEHICLE_TYPES = [
  {
    slug: 'cycle_rickshaw',
    name: 'Cycle Rickshaw',
    icon: 'bike',
    base_fare_inr: 30,
    per_km_rate_inr: 8,
    wait_per_10min_inr: 10,
    free_wait_minutes: 15,
    two_way_multiplier: 1.75,
    max_weight_kg: 80,
    max_dimensions: '90 x 70 x 70 cm',
    supported_modes: ['parcel', 'gas'],
  },
  {
    slug: 'two_wheeler',
    name: 'Scooty / 2-Wheeler',
    icon: 'bike',
    base_fare_inr: 40,
    per_km_rate_inr: 10,
    wait_per_10min_inr: 15,
    free_wait_minutes: 15,
    two_way_multiplier: 1.75,
    max_weight_kg: 15,
    max_dimensions: '40 x 30 x 30 cm',
    supported_modes: ['parcel', 'passenger', 'gas'],
  },
  {
    slug: 'e_rickshaw',
    name: 'E-Rickshaw / Auto',
    icon: 'car-taxi-front',
    base_fare_inr: 70,
    per_km_rate_inr: 15,
    wait_per_10min_inr: 20,
    free_wait_minutes: 15,
    two_way_multiplier: 1.75,
    max_weight_kg: 150,
    max_dimensions: '100 x 80 x 80 cm',
    supported_modes: ['parcel', 'passenger', 'gas'],
  },
  {
    slug: 'mini_van',
    name: 'Mini Van / Alto',
    icon: 'car',
    base_fare_inr: 120,
    per_km_rate_inr: 20,
    wait_per_10min_inr: 25,
    free_wait_minutes: 15,
    two_way_multiplier: 1.75,
    max_weight_kg: 300,
    max_dimensions: '130 x 100 x 90 cm',
    supported_modes: ['parcel', 'passenger'],
  },
  {
    slug: 'pickup_truck',
    name: 'Pickup / Bolero',
    icon: 'truck',
    base_fare_inr: 250,
    per_km_rate_inr: 30,
    wait_per_10min_inr: 40,
    free_wait_minutes: 20,
    two_way_multiplier: 1.75,
    max_weight_kg: 1000,
    max_dimensions: '220 x 150 x 120 cm',
    supported_modes: ['parcel', 'gas'],
  },
] as const;

async function listAllSimAuthUsers(
  supabaseAdmin: SupabaseClient
): Promise<Map<string, { id: string; email: string; user_metadata?: Record<string, unknown> }>> {
  const byEmail = new Map<
    string,
    { id: string; email: string; user_metadata?: Record<string, unknown> }
  >();
  let page = 1;
  const perPage = 200;
  for (let guard = 0; guard < 15; guard += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`auth.admin.listUsers failed: ${error.message}`);
    const users = data?.users || [];
    for (const u of users) {
      if (u.email && u.email.toLowerCase().endsWith(SIM_DOMAIN)) {
        byEmail.set(u.email.toLowerCase(), {
          id: u.id,
          email: u.email.toLowerCase(),
          user_metadata: (u.user_metadata as Record<string, unknown> | undefined) || {},
        });
      }
    }
    if (users.length < perPage) break;
    page += 1;
  }
  return byEmail;
}

async function ensureSimAuthUser(
  supabaseAdmin: SupabaseClient,
  existingByEmail: Map<
    string,
    { id: string; email: string; user_metadata?: Record<string, unknown> }
  >,
  spec: V40SeedPersonaSpec,
  simPassword: string
): Promise<string> {
  assertSimEmail(spec.email);
  const key = spec.email.toLowerCase();
  const existing = existingByEmail.get(key);

  if (existing) {
    const { data, error } = await supabaseAdmin.auth.admin.updateUserById(existing.id, {
      password: simPassword,
      email_confirm: true,
      user_metadata: {
        ...(existing.user_metadata || {}),
        full_name: spec.fullName,
        name: spec.fullName,
        phone: spec.phone,
        locality: spec.locality,
      },
    });
    if (error) throw new Error(`updateUserById(${spec.email}) failed: ${error.message}`);
    return data.user.id;
  }

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: spec.email,
    password: simPassword,
    email_confirm: true,
    user_metadata: {
      full_name: spec.fullName,
      name: spec.fullName,
      phone: spec.phone,
      locality: spec.locality,
    },
  });
  if (error) throw new Error(`createUser(${spec.email}) failed: ${error.message}`);
  existingByEmail.set(key, { id: data.user.id, email: key });
  return data.user.id;
}

async function upsertSimProfile(
  supabaseAdmin: SupabaseClient,
  userId: string,
  spec: V40SeedPersonaSpec,
  hubId: string,
  warnings: string[]
): Promise<string> {
  const nowIso = new Date().toISOString();
  const buildPayload = (roleValue: string) => ({
    id: userId,
    email: spec.email,
    full_name: spec.fullName,
    name: spec.fullName,
    phone: spec.phone,
    role: roleValue,
    default_hub_id: hubId,
    preferred_locality: spec.locality,
    onboarding_completed_at: nowIso,
    is_active: true,
    updated_at: nowIso,
  });

  const { error } = await supabaseAdmin
    .from('profiles')
    .upsert(buildPayload(spec.dbRole), { onConflict: 'id' });

  if (!error) return spec.dbRole;

  // Fallback when live profiles_role_check restricts 'advertiser' to partner_applications + 'visitor'
  if (
    spec.dbRole === 'advertiser' &&
    /profiles_role_check|check constraint|23514/i.test(error.message)
  ) {
    const { error: fallbackErr } = await supabaseAdmin
      .from('profiles')
      .upsert(buildPayload('visitor'), { onConflict: 'id' });
    if (fallbackErr) {
      throw new Error(`Profile upsert fallback failed for ${spec.email}: ${fallbackErr.message}`);
    }
    warnings.push(
      `profiles_role_check does not include 'advertiser'; assigned role='visitor' + approved advertiser partner_application for ${spec.email}.`
    );
    return 'visitor';
  }

  throw new Error(`Profile upsert failed for ${spec.email}: ${error.message}`);
}

async function ensureApprovedPartnerApplication(
  supabaseAdmin: SupabaseClient,
  userId: string,
  hubId: string,
  spec: V40SeedPersonaSpec
): Promise<void> {
  if (!spec.kycTrack) return;
  const { data: existing } = await supabaseAdmin
    .from('partner_applications')
    .select('id')
    .eq('applicant_id', userId)
    .eq('application_type', spec.kycTrack)
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const appCode = `SIM-${spec.id.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)}`;
  const payload = {
    application_code: appCode,
    applicant_id: userId,
    hub_id: hubId,
    application_type: spec.kycTrack,
    status: 'approved',
    full_name: spec.fullName,
    phone: spec.phone,
    whatsapp_number: spec.phone,
    preferred_contact: 'whatsapp',
    locality: spec.locality,
    business_name: spec.businessName || spec.fullName,
    business_vertical: spec.businessVertical || null,
    vehicle_type: spec.driverVehicleSlug || null,
    vehicle_reg_no: spec.driverVehicleRegNo || null,
    license_no: spec.driverLicenseNo || null,
    organization_name: spec.kycTrack === 'advertiser' ? spec.businessName || spec.fullName : null,
    fee_acknowledged: true,
    reviewer_notes: 'Auto-approved by v40-I3 demo seeder.',
    reviewed_at: nowIso,
    updated_at: nowIso,
  };

  if (existing?.id) {
    await supabaseAdmin.from('partner_applications').update(payload).eq('id', existing.id);
  } else {
    await supabaseAdmin.from('partner_applications').insert(payload);
  }
}

interface PlanLookupRow {
  id: string;
  slug: string;
  is_addon: boolean;
  is_default_free: boolean;
  entitlements?: Record<string, unknown> | null;
}

interface PlanPriceRow {
  id: string;
  plan_id: string;
  duration_days: number;
  price_inr: number;
}

async function ensureActiveSubscription(
  supabaseAdmin: SupabaseClient,
  params: {
    userId: string;
    email: string;
    plan: PlanLookupRow;
    priceRow?: PlanPriceRow;
    durationDays: number;
    endsAt: string;
    parentSubscriptionId?: string | null;
    stackQuantity?: number;
    paymentRef: string;
  }
): Promise<string> {
  const nowIso = new Date().toISOString();
  const { data: existing } = await supabaseAdmin
    .from('user_subscriptions')
    .select('id')
    .eq('user_id', params.userId)
    .eq('plan_id', params.plan.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const payload = {
    user_id: params.userId,
    plan_id: params.plan.id,
    price_id: params.priceRow?.id ?? null,
    status: 'active',
    starts_at: nowIso,
    ends_at: params.endsAt,
    expires_at: params.endsAt,
    parent_subscription_id: params.parentSubscriptionId ?? null,
    stack_quantity: params.stackQuantity ?? 1,
    payment_ref: params.paymentRef,
    admin_notes: 'Provisioned by v40-I3 complete demo reseeder',
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('user_subscriptions')
      .update(payload)
      .eq('id', existing.id);
    if (error) {
      throw new Error(`Update subscription (${params.email}/${params.plan.slug}) failed: ${error.message}`);
    }
    return existing.id;
  }

  const { data: created, error } = await supabaseAdmin
    .from('user_subscriptions')
    .insert(payload)
    .select('id')
    .single();
  if (error || !created?.id) {
    throw new Error(`Insert subscription (${params.email}/${params.plan.slug}) failed: ${error?.message || 'no id'}`);
  }
  return created.id;
}

/** EWKT for the PostGIS `listings.location` geometry column (SRID 4326, lng/lat order). */
function toEwktPoint(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `SRID=4326;POINT(${lng} ${lat})`;
}

type CanonicalCategory = { id: string; rootKey: string; label: string };
const canonicalCategoryCache = new Map<string, CanonicalCategory | null>();

/** Resolve an official taxonomy node by slug → `{ id, root_key, display_name }` (cached per run). */
async function resolveCanonicalCategory(
  supabaseAdmin: SupabaseClient,
  slug: string,
  warnings: string[]
): Promise<CanonicalCategory | null> {
  if (canonicalCategoryCache.has(slug)) return canonicalCategoryCache.get(slug) ?? null;
  const { data, error } = await supabaseAdmin
    .from('categories')
    .select('id, root_key, display_name, name')
    .eq('slug', slug)
    .eq('is_active', true)
    .order('depth', { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = data as
    | { id: string; root_key: string | null; display_name: string | null; name: string | null }
    | null;
  const resolved: CanonicalCategory | null =
    !error && row?.id && row.root_key
      ? { id: row.id, rootKey: row.root_key, label: row.display_name || row.name || slug }
      : null;
  if (!resolved) {
    warnings.push(`Canonical category "${slug}" not found; falling back to legacy category text.`);
  }
  canonicalCategoryCache.set(slug, resolved);
  return resolved;
}

async function upsertListingByTitle(
  supabaseAdmin: SupabaseClient,
  params: {
    ownerId: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string;
    hubId: string;
    title: string;
    category: string;
    subcategory: string;
    listingVertical: string;
    rootKey: string;
    locality: string;
    address: string;
    lat: number;
    lng: number;
    shortDescription: string;
    description: string;
    coverImage: string;
    galleryImages: string[];
    youtubeUrls: string[];
    paidUntil: string | null;
    isPrimaryFreeListing?: boolean;
    bookingEnabled?: boolean;
    bookingMode?:
      | 'none'
      | 'slot_hourly'
      | 'day_hall'
      | 'nightly_stay'
      | 'per_seat_matrix'
      | 'per_person'
      | 'appointment_slot';
    realEstateDetails?: Record<string, unknown> | null;
    featureConfig?: Record<string, unknown>;
    customTags?: string[];
    /** Canonical L1/L2/L3 taxonomy slug (e.g. `plots_land_sale`); resolved to `category_id`. */
    categorySlug?: string;
  },
  warnings: string[]
): Promise<string> {
  const resolvedCategory = params.categorySlug
    ? await resolveCanonicalCategory(supabaseAdmin, params.categorySlug, warnings)
    : null;
  const { data: existing } = await supabaseAdmin
    .from('listings')
    .select('id')
    .eq('title', params.title)
    .eq('hub_id', params.hubId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const basePayload: Record<string, unknown> = {
    owner_id: params.ownerId,
    owner_name: params.ownerName,
    contact_email: params.ownerEmail,
    contact_phone: params.ownerPhone,
    phone: params.ownerPhone,
    whatsapp: params.ownerPhone,
    hub_id: params.hubId,
    title: params.title,
    category: resolvedCategory?.label ?? params.category,
    subcategory: params.subcategory,
    listing_vertical: resolvedCategory?.rootKey ?? params.listingVertical,
    root_key: resolvedCategory?.rootKey ?? params.rootKey,
    ...(resolvedCategory ? { category_id: resolvedCategory.id } : {}),
    locality: params.locality,
    address: params.address,
    // PostGIS geometry column: EWKT point (lng lat order), never free-text address
    location: toEwktPoint(params.lat, params.lng),
    lat: params.lat,
    lng: params.lng,
    coordinates: { lat: params.lat, lng: params.lng },
    short_description: params.shortDescription,
    description: params.description,
    cover_image: params.coverImage,
    gallery_images: params.galleryImages,
    youtube_urls: params.youtubeUrls,
    status: 'published',
    lifecycle_status: 'active',
    verification_status: 'approved',
    is_verified: true,
    is_featured_demo: true,
    is_primary_free_listing: Boolean(params.isPrimaryFreeListing),
    booking_enabled: Boolean(params.bookingEnabled),
    booking_mode: params.bookingMode || 'none',
    paid_until: params.paidUntil,
    real_estate_details: params.realEstateDetails ?? null,
    feature_config: params.featureConfig ?? {},
    custom_tags: params.customTags ?? ['v40-demo'],
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('listings')
      .update(basePayload)
      .eq('id', existing.id);
    if (!error) return existing.id;
    // Graceful retry if youtube_urls column is not yet migrated in live DB
    if (/youtube_urls/i.test(error.message)) {
      const { youtube_urls: _drop, ...withoutYt } = basePayload;
      void _drop;
      const { error: retryErr } = await supabaseAdmin
        .from('listings')
        .update(withoutYt)
        .eq('id', existing.id);
      if (retryErr) throw new Error(`Listing update(${params.title}) failed: ${retryErr.message}`);
      warnings.push(`listings.youtube_urls column missing on live DB; run v40i migration before expecting YouTube embeds on "${params.title}".`);
      return existing.id;
    }
    throw new Error(`Listing update(${params.title}) failed: ${error.message}`);
  }

  const { data: created, error } = await supabaseAdmin
    .from('listings')
    .insert(basePayload)
    .select('id')
    .single();
  if (!error && created?.id) return created.id;

  if (error && /youtube_urls/i.test(error.message)) {
    const { youtube_urls: _drop, ...withoutYt } = basePayload;
    void _drop;
    const { data: retried, error: retryErr } = await supabaseAdmin
      .from('listings')
      .insert(withoutYt)
      .select('id')
      .single();
    if (retryErr || !retried?.id) {
      throw new Error(`Listing insert(${params.title}) failed: ${retryErr?.message || 'no id'}`);
    }
    warnings.push(`listings.youtube_urls column missing on live DB; run v40i migration before expecting YouTube embeds on "${params.title}".`);
    return retried.id;
  }

  throw new Error(`Listing insert(${params.title}) failed: ${error?.message || 'no id'}`);
}

async function upsertProductBySkuOrTitle(
  supabaseAdmin: SupabaseClient,
  listingId: string,
  ownerId: string,
  hubId: string,
  paidUntil: string,
  item: {
    sku: string;
    title: string;
    description: string;
    price: number;
    unitLabel: string;
    category: string;
    stockQuantity: number;
    thumbnailUrl: string;
    youtubeUrl?: string | null;
    sortOrder: number;
  },
  warnings: string[]
): Promise<string> {
  const { data: existing } = await supabaseAdmin
    .from('marketplace_products')
    .select('id')
    .eq('listing_id', listingId)
    .or(`sku.eq.${item.sku},title.eq.${item.title}`)
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    listing_id: listingId,
    owner_id: ownerId,
    hub_id: hubId,
    sku: item.sku,
    title: item.title,
    description: item.description,
    price: item.price,
    unit: item.unitLabel,
    unit_label: item.unitLabel,
    category: item.category,
    shop_category_tag: item.category,
    in_stock: true,
    track_inventory: true,
    stock_count: item.stockQuantity,
    stock_quantity: item.stockQuantity,
    supports_pick_n_drop: true,
    thumbnail_url: item.thumbnailUrl,
    image_urls: [item.thumbnailUrl],
    youtube_url: item.youtubeUrl ?? null,
    is_active: true,
    is_published: true,
    paid_until: paidUntil,
    sort_order: item.sortOrder,
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('marketplace_products')
      .update(payload)
      .eq('id', existing.id);
    if (!error) return existing.id;
    if (/youtube_url/i.test(error.message)) {
      const { youtube_url: _drop, ...withoutYt } = payload;
      void _drop;
      const { error: retryErr } = await supabaseAdmin
        .from('marketplace_products')
        .update(withoutYt)
        .eq('id', existing.id);
      if (retryErr) throw new Error(`Product update(${item.sku}) failed: ${retryErr.message}`);
      warnings.push(`marketplace_products.youtube_url missing; apply v40i migration.`);
      return existing.id;
    }
    throw new Error(`Product update(${item.sku}) failed: ${error.message}`);
  }

  const { data: created, error } = await supabaseAdmin
    .from('marketplace_products')
    .insert(payload)
    .select('id')
    .single();
  if (!error && created?.id) return created.id;

  if (error && /youtube_url/i.test(error.message)) {
    const { youtube_url: _drop, ...withoutYt } = payload;
    void _drop;
    const { data: retried, error: retryErr } = await supabaseAdmin
      .from('marketplace_products')
      .insert(withoutYt)
      .select('id')
      .single();
    if (retryErr || !retried?.id) {
      throw new Error(`Product insert(${item.sku}) failed: ${retryErr?.message || 'no id'}`);
    }
    warnings.push(`marketplace_products.youtube_url missing; apply v40i migration.`);
    return retried.id;
  }

  throw new Error(`Product insert(${item.sku}) failed: ${error?.message || 'no id'}`);
}

async function upsertMenuItemByName(
  supabaseAdmin: SupabaseClient,
  listingId: string,
  hubId: string,
  dish: {
    name: string;
    categoryName: string;
    description: string;
    dietType: 'veg' | 'non_veg' | 'egg';
    basePriceInr: number;
    isBestseller?: boolean;
    isSpicy?: boolean;
    imageUrl: string;
    youtubeUrl?: string | null;
    sortOrder: number;
  },
  warnings: string[]
): Promise<string> {
  const { data: existing } = await supabaseAdmin
    .from('restaurant_menu_items')
    .select('id')
    .eq('listing_id', listingId)
    .eq('name', dish.name)
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    listing_id: listingId,
    hub_id: hubId,
    name: dish.name,
    category_name: dish.categoryName,
    description: dish.description,
    diet_type: dish.dietType,
    base_price_inr: dish.basePriceInr,
    is_bestseller: Boolean(dish.isBestseller),
    is_spicy: Boolean(dish.isSpicy),
    in_stock: true,
    prep_time_mins: 15,
    image_url: dish.imageUrl,
    youtube_url: dish.youtubeUrl ?? null,
    sort_order: dish.sortOrder,
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('restaurant_menu_items')
      .update(payload)
      .eq('id', existing.id);
    if (!error) return existing.id;
    if (/youtube_url/i.test(error.message)) {
      const { youtube_url: _drop, ...withoutYt } = payload;
      void _drop;
      const { error: retryErr } = await supabaseAdmin
        .from('restaurant_menu_items')
        .update(withoutYt)
        .eq('id', existing.id);
      if (retryErr) throw new Error(`Menu update(${dish.name}) failed: ${retryErr.message}`);
      warnings.push(`restaurant_menu_items.youtube_url missing; apply v40i migration.`);
      return existing.id;
    }
    throw new Error(`Menu update(${dish.name}) failed: ${error.message}`);
  }

  const { data: created, error } = await supabaseAdmin
    .from('restaurant_menu_items')
    .insert(payload)
    .select('id')
    .single();
  if (!error && created?.id) return created.id;

  if (error && /youtube_url/i.test(error.message)) {
    const { youtube_url: _drop, ...withoutYt } = payload;
    void _drop;
    const { data: retried, error: retryErr } = await supabaseAdmin
      .from('restaurant_menu_items')
      .insert(withoutYt)
      .select('id')
      .single();
    if (retryErr || !retried?.id) {
      throw new Error(`Menu insert(${dish.name}) failed: ${retryErr?.message || 'no id'}`);
    }
    warnings.push(`restaurant_menu_items.youtube_url missing; apply v40i migration.`);
    return retried.id;
  }

  throw new Error(`Menu insert(${dish.name}) failed: ${error?.message || 'no id'}`);
}

async function upsertBookingResourceByName(
  supabaseAdmin: SupabaseClient,
  listingId: string,
  hubId: string,
  res: {
    resourceVertical: 'booking_venue' | 'hotel_stay';
    name: string;
    description: string;
    bookingUnit: 'hourly' | 'slot' | 'half_day' | 'full_day' | 'weekly' | 'nightly';
    slotDurationMins: number;
    openHour: number;
    closeHour: number;
    totalUnits: number;
    maxGuests: number;
    baseRateInr: number;
    peakRateInr: number | null;
    peakStartHour: number | null;
    advancePercent: number;
    photos: string[];
    sortOrder: number;
  }
): Promise<string> {
  const { data: existing } = await supabaseAdmin
    .from('listing_booking_resources')
    .select('id')
    .eq('listing_id', listingId)
    .eq('name', res.name)
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const payload = {
    listing_id: listingId,
    hub_id: hubId,
    resource_vertical: res.resourceVertical,
    name: res.name,
    description: res.description,
    booking_unit: res.bookingUnit,
    slot_duration_mins: res.slotDurationMins,
    open_hour: res.openHour,
    close_hour: res.closeHour,
    total_units: res.totalUnits,
    max_guests: res.maxGuests,
    base_rate_inr: res.baseRateInr,
    peak_rate_inr: res.peakRateInr,
    peak_start_hour: res.peakStartHour,
    advance_percent: res.advancePercent,
    photos: res.photos,
    is_active: true,
    sort_order: res.sortOrder,
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('listing_booking_resources')
      .update(payload)
      .eq('id', existing.id);
    if (error) throw new Error(`Booking resource update(${res.name}) failed: ${error.message}`);
    return existing.id;
  }

  const { data: created, error } = await supabaseAdmin
    .from('listing_booking_resources')
    .insert(payload)
    .select('id')
    .single();
  if (error || !created?.id) {
    throw new Error(`Booking resource insert(${res.name}) failed: ${error?.message || 'no id'}`);
  }
  return created.id;
}

async function upsertBulletinByTitle(
  supabaseAdmin: SupabaseClient,
  params: {
    authorId: string;
    hubId: string;
    title: string;
    category: 'announcement' | 'job' | 'advertisement' | 'notice' | 'event';
    excerpt: string;
    bodyText: string;
    locality: string;
    imageUrl: string;
    youtubeVideoId?: string | null;
    phone: string;
    paidUntil: string;
  }
): Promise<string> {
  const { data: existing } = await supabaseAdmin
    .from('bulletins')
    .select('id')
    .eq('author_id', params.authorId)
    .eq('title', params.title)
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const payload = {
    author_id: params.authorId,
    hub_id: params.hubId,
    target_hub_ids: [params.hubId],
    category: params.category,
    title: params.title,
    excerpt: params.excerpt,
    content_json: {
      blocks: [
        { type: 'paragraph', text: params.bodyText },
      ],
      body: params.bodyText,
    },
    image_urls: [params.imageUrl],
    youtube_video_id: params.youtubeVideoId ?? null,
    contact_channels: {
      phone: params.phone,
      whatsapp: params.phone,
    },
    locality: params.locality,
    status: 'published',
    is_verified: true,
    is_pinned: false,
    paid_until: params.paidUntil,
    expires_at: addDaysIso(30),
    updated_at: nowIso,
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('bulletins')
      .update(payload)
      .eq('id', existing.id);
    if (error) throw new Error(`Bulletin update(${params.title}) failed: ${error.message}`);
    return existing.id;
  }

  const { data: created, error } = await supabaseAdmin
    .from('bulletins')
    .insert(payload)
    .select('id')
    .single();
  if (error || !created?.id) {
    throw new Error(`Bulletin insert(${params.title}) failed: ${error?.message || 'no id'}`);
  }
  return created.id;
}

/**
 * Main idempotent entry point for provisioning / resetting all 21 `@sim.ddoodle.in`
 * personas, subscriptions (base + co-termed add-ons), listings, products, menu dishes,
 * booking resources, bus routes/schedules, real-estate polygon, bulletins, staff delegations,
 * 5 fleet drivers, and Lamka Hub Manager.
 */
export async function runV40CompleteDemoSeed(
  supabaseAdmin: SupabaseClient,
  options?: { simPassword?: string }
): Promise<V40SeedResult> {
  const simPassword = normalizeEnvString(options?.simPassword) || resolveSimPassword();
  const warnings: string[] = [];
  const seededAt = new Date().toISOString();

  // ── 1. Ensure Churachandpur (Lamka) Service Hub ─────────────────────────────
  let hubId: string;
  const { data: existingHub } = await supabaseAdmin
    .from('service_hubs')
    .select('id')
    .eq('slug', 'churachandpur')
    .maybeSingle();

  if (existingHub?.id) {
    hubId = String(existingHub.id);
  } else {
    const { data: createdHub, error: hubErr } = await supabaseAdmin
      .from('service_hubs')
      .insert({
        slug: 'churachandpur',
        name: 'Churachandpur (Lamka)',
        state: 'Manipur',
        center_lat: 24.333,
        center_lng: 93.679,
        service_radius_km: 25,
        default_zoom: 14,
        status: 'active',
        is_default: true,
        sort_order: 1,
      })
      .select('id')
      .single();
    if (hubErr || !createdHub?.id) {
      throw new Error(`Failed to ensure churachandpur service_hub: ${hubErr?.message || 'no id'}`);
    }
    hubId = String(createdHub.id);
  }

  // ── 2. Ensure all 5 Fleet Vehicle Types + Hub Vehicle Rates ─────────────────
  for (const vt of FLEET_VEHICLE_TYPES) {
    const { data: vtRow, error: vtErr } = await supabaseAdmin
      .from('vehicle_types')
      .upsert(
        {
          slug: vt.slug,
          name: vt.name,
          icon: vt.icon,
          base_fare_inr: vt.base_fare_inr,
          per_km_rate_inr: vt.per_km_rate_inr,
          wait_per_10min_inr: vt.wait_per_10min_inr,
          free_wait_minutes: vt.free_wait_minutes,
          two_way_multiplier: vt.two_way_multiplier,
          max_weight_kg: vt.max_weight_kg,
          max_dimensions: vt.max_dimensions,
          supported_modes: [...vt.supported_modes],
          is_active: true,
        },
        { onConflict: 'slug' }
      )
      .select('id')
      .maybeSingle();

    if (vtErr) {
      warnings.push(`vehicle_types(${vt.slug}) upsert warning: ${vtErr.message}`);
    } else if (vtRow?.id) {
      await supabaseAdmin.from('hub_vehicle_rates').upsert(
        {
          hub_id: hubId,
          vehicle_type_id: vtRow.id,
          is_enabled_in_hub: true,
          base_fare_inr: vt.base_fare_inr,
          per_km_rate_inr: vt.per_km_rate_inr,
          wait_per_10min_inr: vt.wait_per_10min_inr,
          free_wait_minutes: vt.free_wait_minutes,
          two_way_multiplier: vt.two_way_multiplier,
        },
        { onConflict: 'hub_id,vehicle_type_id' }
      );
    }
  }

  // ── 3. Load Seeded Plans & Price Slabs (from v40i migration) ────────────────
  const { data: plansRows, error: plansErr } = await supabaseAdmin
    .from('subscription_plans')
    .select('id, slug, is_addon, is_default_free, entitlements');
  if (plansErr) throw new Error(`Failed to load subscription_plans: ${plansErr.message}`);

  const planBySlug = new Map<string, PlanLookupRow>();
  for (const row of (plansRows || []) as PlanLookupRow[]) {
    if (row.slug) planBySlug.set(row.slug, row);
    if (row.is_default_free) planBySlug.set('default-free-tier', row);
  }

  const { data: priceRows } = await supabaseAdmin
    .from('subscription_plan_prices')
    .select('id, plan_id, duration_days, price_inr')
    .eq('is_active', true);

  const priceByPlanAndDays = new Map<string, PlanPriceRow>();
  for (const pr of (priceRows || []) as PlanPriceRow[]) {
    priceByPlanAndDays.set(`${pr.plan_id}:${pr.duration_days}`, pr);
  }

  // ── 4. Provision / Reset All 21 @sim.ddoodle.in Auth Users & Profiles ───────
  const existingSimUsers = await listAllSimAuthUsers(supabaseAdmin);
  const personasOut: V40SeedResult['personas'] = {};
  const userIdByKey: Record<string, string> = {};
  const subscriptionsOut: V40SeedResult['subscriptions'] = [];
  const driversOut: V40SeedResult['drivers'] = [];
  const paidUntilByOwnerKey: Record<string, string | null> = {};

  for (const spec of V40_PERSONA_SPECS) {
    const userId = await ensureSimAuthUser(supabaseAdmin, existingSimUsers, spec, simPassword);
    userIdByKey[spec.id] = userId;

    const assignedRole = await upsertSimProfile(supabaseAdmin, userId, spec, hubId, warnings);
    await ensureApprovedPartnerApplication(supabaseAdmin, userId, hubId, spec);

    // Provision Base Plan + Co-Termed Add-On subscriptions
    if (spec.basePlanSlug) {
      const basePlan = planBySlug.get(spec.basePlanSlug);
      if (!basePlan) {
        warnings.push(
          `Subscription plan "${spec.basePlanSlug}" not found for ${spec.email}; apply migration 20261217_v40i_youtube_embeds_and_starter_plans_seed.sql first.`
        );
        paidUntilByOwnerKey[spec.id] = addDaysIso(spec.baseDurationDays || 30);
      } else if (basePlan.is_default_free) {
        // Default free tier: cancel any stale paid base subscriptions for owner.free
        await supabaseAdmin
          .from('user_subscriptions')
          .update({ status: 'expired', updated_at: new Date().toISOString() })
          .eq('user_id', userId)
          .in('status', ['active', 'trialing']);
        paidUntilByOwnerKey[spec.id] = null;
      } else {
        const durationDays = spec.baseDurationDays || 30;
        const baseEndsAt = addDaysIso(durationDays);
        const basePrice = priceByPlanAndDays.get(`${basePlan.id}:${durationDays}`);
        const baseSubId = await ensureActiveSubscription(supabaseAdmin, {
          userId,
          email: spec.email,
          plan: basePlan,
          priceRow: basePrice,
          durationDays,
          endsAt: baseEndsAt,
          parentSubscriptionId: null,
          stackQuantity: 1,
          paymentRef: `V40-SEED-${spec.id.toUpperCase()}-BASE`,
        });
        paidUntilByOwnerKey[spec.id] = baseEndsAt;
        subscriptionsOut.push({
          email: spec.email,
          planSlug: basePlan.slug,
          durationDays,
          subscriptionId: baseSubId,
          parentSubscriptionId: null,
        });

        if (spec.addonPlanSlug) {
          const addonPlan = planBySlug.get(spec.addonPlanSlug);
          if (!addonPlan) {
            warnings.push(
              `Add-on plan "${spec.addonPlanSlug}" not found for ${spec.email}; apply v40i migration.`
            );
          } else {
            const addonPrice = priceByPlanAndDays.get(`${addonPlan.id}:${durationDays}`);
            const addonSubId = await ensureActiveSubscription(supabaseAdmin, {
              userId,
              email: spec.email,
              plan: addonPlan,
              priceRow: addonPrice,
              durationDays,
              endsAt: baseEndsAt,
              parentSubscriptionId: baseSubId,
              stackQuantity: spec.addonStackQty || 1,
              paymentRef: `V40-SEED-${spec.id.toUpperCase()}-ADDON`,
            });
            subscriptionsOut.push({
              email: spec.email,
              planSlug: addonPlan.slug,
              durationDays,
              subscriptionId: addonSubId,
              parentSubscriptionId: baseSubId,
            });
          }
        }
      }
    }

    // Provision Verified Online Driver rows (both `drivers` and `driver_profiles`)
    if (spec.dbRole === 'driver' && spec.driverVehicleSlug) {
      const { data: driverRow, error: drvErr } = await supabaseAdmin
        .from('drivers')
        .upsert(
          {
            profile_id: userId,
            full_name: spec.fullName,
            phone: spec.phone,
            license_no: spec.driverLicenseNo || `MN02-2026-${spec.id.toUpperCase()}`,
            hub_id: hubId,
            vehicle_type: spec.driverVehicleSlug,
            vehicle_reg_no: spec.driverVehicleRegNo || 'MN-02-SIM-001',
            kyc_status: 'verified',
            kyc_verified: true,
            is_online: true,
            is_active: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'profile_id' }
        )
        .select('id')
        .single();
      if (drvErr) {
        throw new Error(`drivers upsert failed for ${spec.email}: ${drvErr.message}`);
      }

      const { error: dpErr } = await supabaseAdmin.from('driver_profiles').upsert(
        {
          user_id: userId,
          hub_id: hubId,
          vehicle_type: spec.driverVehicleSlug,
          vehicle_reg_no: spec.driverVehicleRegNo || 'MN-02-SIM-001',
          kyc_status: 'verified',
          is_online: true,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (dpErr) {
        warnings.push(`driver_profiles upsert warning for ${spec.email}: ${dpErr.message}`);
      }

      driversOut.push({
        email: spec.email,
        vehicleType: spec.driverVehicleSlug,
        regNo: spec.driverVehicleRegNo || 'MN-02-SIM-001',
        driverId: driverRow.id,
      });
    }

    // Provision Lamka Hub Manager assignment (`hub_managers` matched by `profile_id`)
    if (spec.dbRole === 'hub_manager') {
      const { error: hmErr } = await supabaseAdmin.from('hub_managers').upsert(
        {
          profile_id: userId,
          hub_id: hubId,
          can_confirm_manual_payments: true,
          can_edit_rates: true,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'profile_id,hub_id' }
      );
      if (hmErr) {
        throw new Error(`hub_managers upsert failed for ${spec.email}: ${hmErr.message}`);
      }
    }

    personasOut[spec.id] = {
      id: userId,
      email: spec.email,
      fullName: spec.fullName,
      role: assignedRole,
      roleBadge: spec.roleBadge,
      group: spec.group,
      ...(spec.basePlanSlug ? { basePlanSlug: spec.basePlanSlug } : {}),
      ...(spec.addonPlanSlug ? { addonPlanSlug: spec.addonPlanSlug } : {}),
    };
  }

  // ── 5. Seed All 11 Storefront & Property Listings + Vertical Data ───────────
  const listingsOut: V40SeedResult['listings'] = {};
  const specById = new Map(V40_PERSONA_SPECS.map((s) => [s.id, s]));

  // 5.1 Owner Free → Mission Road Tailors & Alterations
  {
    const spec = specById.get('owner_free')!;
    const id = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_free,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Mission Road Tailors & Alterations',
        category: 'Services',
        subcategory: 'Tailoring & Alterations',
        listingVertical: 'general',
        rootKey: 'general',
        locality: 'Mission Road',
        address: 'Near Mission Road Crossing, Churachandpur (Lamka)',
        lat: 24.3318,
        lng: 93.6815,
        shortDescription: 'Custom ethnic wear stitching, school uniforms & same-day alterations.',
        description:
          'Neighbourhood tailoring studio on Mission Road offering puan-chei stitching, uniform fittings, and direct walk-in enquiries.',
        coverImage: 'https://picsum.photos/seed/mission-tailors-lamka/960/640',
        galleryImages: ['https://picsum.photos/seed/mission-tailors-lamka/960/640'],
        youtubeUrls: [],
        paidUntil: null,
        isPrimaryFreeListing: true,
        customTags: ['tailor', 'alterations', 'free-tier-demo'],
      },
      warnings
    );
    listingsOut.missionRoadTailors = {
      id,
      title: 'Mission Road Tailors & Alterations',
      vertical: 'general',
      ownerEmail: spec.email,
    };
  }

  // 5.2 Owner All-in-One → Lamka Hub Mart & Print (Shop + Print + POS + 3 Products + YouTube)
  {
    const spec = specById.get('owner_allinone')!;
    const paidUntil = paidUntilByOwnerKey.owner_allinone || addDaysIso(360);
    const id = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_allinone,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Lamka Hub Mart & Print',
        category: 'Shopping & Retail',
        subcategory: 'Supermarket & Copy Desk',
        listingVertical: 'shop_catalogue',
        rootKey: 'shop_catalogue',
        locality: 'Central Lamka',
        address: 'Tedim Road Main Bazar, Churachandpur (Lamka)',
        lat: 24.3336,
        lng: 93.6798,
        shortDescription:
          'Hybrid daily-needs supermarket, Counter POS billing desk & express document print counter.',
        description:
          'Flagship all-in-one merchant in Central Lamka featuring online basket checkout, instant Counter POS receipts, Pick N Drop delivery, and walk-in printing.',
        coverImage: 'https://picsum.photos/seed/lamka-hub-mart/960/640',
        galleryImages: [
          'https://picsum.photos/seed/lamka-hub-mart/960/640',
          'https://picsum.photos/seed/lamka-hub-print/960/640',
        ],
        youtubeUrls: [SAMPLE_YT.allInOne],
        paidUntil,
        featureConfig: { pos_enabled: true, print_enabled: true, pick_n_drop: true },
        customTags: ['all-in-one', 'supermarket', 'print', 'pos'],
      },
      warnings
    );
    listingsOut.lamkaHubMart = {
      id,
      title: 'Lamka Hub Mart & Print',
      vertical: 'shop_catalogue',
      ownerEmail: spec.email,
    };

    await supabaseAdmin.from('listing_shop_profiles').upsert(
      {
        listing_id: id,
        hub_id: hubId,
        is_accepting_orders: true,
        allow_counter_pickup: true,
        allow_pick_n_drop: true,
        min_order_inr: 100,
        packaging_fee_inr: 10,
        prep_time_mins: 15,
        store_verified: true,
        pickup_instructions: 'Collect from Counter 1 near Tedim Road entrance.',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'listing_id' }
    );

    await supabaseAdmin.from('listing_print_profiles').upsert(
      {
        listing_id: id,
        hub_id: hubId,
        is_accepting_orders: true,
        supports_pick_n_drop: true,
        turnaround_badge: 'Ready in 20 mins',
        pickup_instructions: 'Show order code at Print Desk B.',
        rate_card: {
          a4_bw_single: 3,
          a4_bw_duplex: 5,
          a4_color_single: 12,
          spiral_binding: 35,
          lamination_a4: 25,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'listing_id' }
    );

    const allInOneProducts = [
      {
        sku: 'SKU-HUB-A4',
        title: 'JK Copier A4 Paper Ream (500 Sheets)',
        description: '75 GSM bright white A4 copier sheets for office and student printing.',
        price: 340,
        unitLabel: '1 Ream',
        category: 'Stationery',
        stockQuantity: 35,
        thumbnailUrl: 'https://picsum.photos/seed/hub-a4-ream/640/480',
        youtubeUrl: SAMPLE_YT.allInOne,
        sortOrder: 1,
      },
      {
        sku: 'SKU-HUB-HONEY',
        title: 'Manipur Hill Forest Raw Honey (500g)',
        description: 'Pure multifloral wild honey sourced from Churachandpur foothills.',
        price: 420,
        unitLabel: '500g Jar',
        category: 'Local Produce',
        stockQuantity: 18,
        thumbnailUrl: 'https://picsum.photos/seed/hub-honey/640/480',
        sortOrder: 2,
      },
      {
        sku: 'SKU-HUB-FLASK',
        title: 'Insulated Steel Thermal Flask (1L)',
        description: 'Double-wall stainless steel vacuum flask keeping tea hot for 12 hours.',
        price: 690,
        unitLabel: '1 Piece',
        category: 'Home Essentials',
        stockQuantity: 14,
        thumbnailUrl: 'https://picsum.photos/seed/hub-flask/640/480',
        sortOrder: 3,
      },
    ];
    for (const prod of allInOneProducts) {
      await upsertProductBySkuOrTitle(
        supabaseAdmin,
        id,
        userIdByKey.owner_allinone,
        hubId,
        paidUntil,
        prod,
        warnings
      );
    }
  }

  // 5.3 Owner Shop (+ POS Add-On) → Dorcas Mart & Essentials (4 Products + YouTube)
  {
    const spec = specById.get('owner_shop')!;
    const paidUntil = paidUntilByOwnerKey.owner_shop || addDaysIso(30);
    const id = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_shop,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Dorcas Mart & Essentials',
        category: 'Shopping & Retail',
        subcategory: 'Grocery & Daily Needs',
        listingVertical: 'shop_catalogue',
        rootKey: 'shop_catalogue',
        locality: 'Dorcas Veng',
        address: 'Dorcas Veng Main Lane, New Lamka, Churachandpur',
        lat: 24.3351,
        lng: 93.6862,
        shortDescription:
          'Trusted Dorcas Veng grocery & household mart with Counter POS and Pick N Drop delivery.',
        description:
          'Fresh local rice, hill teas, cold-pressed mustard oil, and daily snacks with live stock counts and fast Lamka dispatch.',
        coverImage: 'https://picsum.photos/seed/dorcas-mart-lamka/960/640',
        galleryImages: [
          'https://picsum.photos/seed/dorcas-mart-lamka/960/640',
          'https://picsum.photos/seed/dorcas-aisle/960/640',
        ],
        youtubeUrls: [SAMPLE_YT.shopListing],
        paidUntil,
        featureConfig: { pos_enabled: true, pick_n_drop: true },
        customTags: ['grocery', 'dorcas-veng', 'pos', 'pick-n-drop'],
      },
      warnings
    );
    listingsOut.dorcasMart = {
      id,
      title: 'Dorcas Mart & Essentials',
      vertical: 'shop_catalogue',
      ownerEmail: spec.email,
    };

    await supabaseAdmin.from('listing_shop_profiles').upsert(
      {
        listing_id: id,
        hub_id: hubId,
        is_accepting_orders: true,
        allow_counter_pickup: true,
        allow_pick_n_drop: true,
        min_order_inr: 50,
        packaging_fee_inr: 10,
        prep_time_mins: 15,
        store_verified: true,
        pickup_instructions: 'Show pickup OTP at Dorcas Mart billing counter.',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'listing_id' }
    );

    const dorcasProducts = [
      {
        sku: 'SKU-RICE-01',
        title: 'Local Chakhao & Sticky Rice (5kg)',
        description: 'Premium locally milled Manipur valley rice pack, fresh harvest.',
        price: 320,
        unitLabel: '5kg Bag',
        category: 'Grains & Staples',
        stockQuantity: 25,
        thumbnailUrl: 'https://picsum.photos/seed/dorcas-rice/640/480',
        youtubeUrl: SAMPLE_YT.shopProduct,
        sortOrder: 1,
      },
      {
        sku: 'SKU-TEA-02',
        title: 'Hill Blend CTC Morning Tea (500g)',
        description: 'Strong aromatic Assam-Manipur CTC blend for crisp morning chai.',
        price: 210,
        unitLabel: '500g Pack',
        category: 'Beverages',
        stockQuantity: 30,
        thumbnailUrl: 'https://picsum.photos/seed/dorcas-tea/640/480',
        sortOrder: 2,
      },
      {
        sku: 'SKU-OIL-03',
        title: 'Kachi Ghani Mustard Oil (1L)',
        description: 'Cold-pressed pure mustard oil ideal for traditional cooking.',
        price: 185,
        unitLabel: '1L Bottle',
        category: 'Cooking Essentials',
        stockQuantity: 22,
        thumbnailUrl: 'https://picsum.photos/seed/dorcas-oil/640/480',
        sortOrder: 3,
      },
      {
        sku: 'SKU-SNACK-04',
        title: 'Roasted Hill Peanuts & Bamboo Shoot Pack',
        description: 'Crunchy local snack combo packed fresh every morning.',
        price: 120,
        unitLabel: '250g Pack',
        category: 'Snacks',
        stockQuantity: 40,
        thumbnailUrl: 'https://picsum.photos/seed/dorcas-snack/640/480',
        sortOrder: 4,
      },
    ];
    for (const prod of dorcasProducts) {
      await upsertProductBySkuOrTitle(
        supabaseAdmin,
        id,
        userIdByKey.owner_shop,
        hubId,
        paidUntil,
        prod,
        warnings
      );
    }
  }

  // 5.4 Owner Booking (+1 Storefront Add-On) → 2 Live Listings: Elim Arena Turf + Lamka Express Travels
  {
    const spec = specById.get('owner_booking')!;
    const paidUntil = paidUntilByOwnerKey.owner_booking || addDaysIso(90);

    // Listing A: Elim Arena 7-a-Side Turf
    const turfId = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_booking,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Elim Arena 7-a-Side Turf',
        category: 'Sports & Venues',
        subcategory: 'Football Turf',
        listingVertical: 'booking_venue',
        rootKey: 'booking_venue',
        locality: 'New Lamka',
        address: 'Elim Veng Sports Complex Road, New Lamka',
        lat: 24.3372,
        lng: 93.6889,
        shortDescription: 'FIFA-grade artificial grass 7-a-side turf with floodlights & hourly slots.',
        description:
          'Book hourly daytime or floodlit evening slots with instant 50% advance deposit lock and QR check-in.',
        coverImage: 'https://picsum.photos/seed/elim-arena-turf/960/640',
        galleryImages: [
          'https://picsum.photos/seed/elim-arena-turf/960/640',
          'https://picsum.photos/seed/elim-turf-lights/960/640',
        ],
        youtubeUrls: [SAMPLE_YT.turf],
        paidUntil,
        bookingEnabled: true,
        bookingMode: 'slot_hourly',
        customTags: ['turf', 'football', 'hourly-booking'],
      },
      warnings
    );
    listingsOut.elimArena = {
      id: turfId,
      title: 'Elim Arena 7-a-Side Turf',
      vertical: 'booking_venue',
      ownerEmail: spec.email,
    };

    await upsertBookingResourceByName(supabaseAdmin, turfId, hubId, {
      resourceVertical: 'booking_venue',
      name: 'Main 7-a-Side Floodlit Pitch',
      description: '60-minute artificial turf slot with match ball, bibs & drinking water.',
      bookingUnit: 'hourly',
      slotDurationMins: 60,
      openHour: 6,
      closeHour: 22,
      totalUnits: 1,
      maxGuests: 16,
      baseRateInr: 800,
      peakRateInr: 1200,
      peakStartHour: 17,
      advancePercent: 50,
      photos: ['https://picsum.photos/seed/elim-arena-turf/960/640'],
      sortOrder: 1,
    });

    // Listing B: Lamka Express Travels (Inter-city Bus + 2D Seat Matrix + Tomorrow Schedule)
    const busId = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_booking,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Lamka Express Travels',
        category: 'Travel & Transport',
        subcategory: 'Inter-City Bus & Counter',
        listingVertical: 'booking_venue',
        rootKey: 'booking_venue',
        locality: 'Tuibong',
        address: 'Tuibong Main Bus Counter, Tedim Road, Churachandpur',
        lat: 24.3424,
        lng: 93.6945,
        shortDescription: 'Daily AC Cruiser & Express Coach connecting Lamka ↔ Imphal & Aizawl.',
        description:
          'Interactive 2D seat selection with transparent per-seat pricing, verified counter boarding OTP, and luggage assistance.',
        coverImage: 'https://picsum.photos/seed/lamka-express-bus/960/640',
        galleryImages: ['https://picsum.photos/seed/lamka-express-bus/960/640'],
        youtubeUrls: [],
        paidUntil,
        bookingEnabled: true,
        bookingMode: 'per_seat_matrix',
        customTags: ['bus', 'intercity', 'seat-matrix', 'storefront-addon'],
      },
      warnings
    );
    listingsOut.lamkaExpress = {
      id: busId,
      title: 'Lamka Express Travels',
      vertical: 'booking_venue',
      ownerEmail: spec.email,
    };

    const routeName = 'Lamka → Imphal Morning AC Express';
    const seatMatrix = buildBusSeatMatrix();
    const totalSeats = seatMatrix.filter((c) => c.cell_type === 'seat').length;

    const { data: existingRoute } = await supabaseAdmin
      .from('bus_routes')
      .select('id')
      .eq('listing_id', busId)
      .eq('route_name', routeName)
      .limit(1)
      .maybeSingle();

    let routeId: string;
    const routePayload = {
      listing_id: busId,
      hub_id: hubId,
      route_name: routeName,
      origin_city: 'Churachandpur (Lamka)',
      destination_city: 'Imphal',
      boarding_points: [{ name: 'Tuibong Bus Counter', landmark: 'Opposite Tuibong Market' }],
      dropping_points: [{ name: 'Imphal Khwairamband Stand' }],
      vehicle_category: 'ac_bus',
      seat_layout: '2x2_32',
      total_seats: totalSeats,
      base_fare_inr: 350,
      estimated_duration_mins: 180,
      amenities: ['AC', 'USB Charging', 'Water Bottle'],
      is_active: true,
      seat_pricing_mode: 'per_seat',
      seat_matrix_rows: 4,
      seat_matrix_cols: 5,
      seat_matrix_json: seatMatrix,
      updated_at: new Date().toISOString(),
    };

    if (existingRoute?.id) {
      routeId = existingRoute.id;
      await supabaseAdmin.from('bus_routes').update(routePayload).eq('id', routeId);
    } else {
      const { data: createdRoute, error: routeErr } = await supabaseAdmin
        .from('bus_routes')
        .insert(routePayload)
        .select('id')
        .single();
      if (routeErr || !createdRoute?.id) {
        throw new Error(`bus_routes insert failed: ${routeErr?.message || 'no id'}`);
      }
      routeId = createdRoute.id;
    }

    const tomorrow = tomorrowDateStr();
    const { data: existingSched } = await supabaseAdmin
      .from('bus_schedules')
      .select('id')
      .eq('route_id', routeId)
      .eq('travel_date', tomorrow)
      .limit(1)
      .maybeSingle();

    const schedPayload = {
      route_id: routeId,
      listing_id: busId,
      hub_id: hubId,
      travel_date: tomorrow,
      departure_time: '07:00:00',
      arrival_time: '10:00:00',
      vehicle_reg_no: 'MN-02-B-7744',
      driver_name: 'Lianmang Gangte',
      driver_phone: '+919862109901',
      fare_inr: 350,
      total_seats: totalSeats,
      blocked_seats: ['1C', '1D'],
      status: 'scheduled',
      seat_pricing_mode: 'per_seat',
      seat_matrix_snapshot: seatMatrix,
      notes: 'v40-demo daily departure',
      updated_at: new Date().toISOString(),
    };

    if (existingSched?.id) {
      await supabaseAdmin.from('bus_schedules').update(schedPayload).eq('id', existingSched.id);
    } else {
      await supabaseAdmin.from('bus_schedules').insert(schedPayload);
    }
  }

  // 5.5 Owner Restaurant (+3 Staff Add-On) → Zion Hill Café & Kitchen (4 Dishes + Table Booking + YouTube)
  {
    const spec = specById.get('owner_restaurant')!;
    const paidUntil = paidUntilByOwnerKey.owner_restaurant || addDaysIso(30);
    const id = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_restaurant,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Zion Hill Café & Kitchen',
        category: 'Food & Dining',
        subcategory: 'Café & Local Kitchen',
        listingVertical: 'restaurant_food',
        rootKey: 'restaurant_food',
        locality: 'Zion Veng',
        address: 'Zion Veng Hilltop Viewpoint Road, Churachandpur',
        lat: 24.3304,
        lng: 93.6838,
        shortDescription:
          'Artisanal hill coffee, smoked pork thalis, momos & cozy dining table bookings.',
        description:
          'Popular Zion Veng café serving freshly brewed Manipur Arabica coffee, steamed momos, and local platters with table reservations and Pick N Drop food delivery.',
        coverImage: 'https://picsum.photos/seed/zion-hill-cafe/960/640',
        galleryImages: [
          'https://picsum.photos/seed/zion-hill-cafe/960/640',
          'https://picsum.photos/seed/zion-cafe-interior/960/640',
        ],
        youtubeUrls: [SAMPLE_YT.cafeListing],
        paidUntil,
        bookingEnabled: true,
        bookingMode: 'appointment_slot',
        customTags: ['cafe', 'restaurant', 'table-booking', 'momos'],
      },
      warnings
    );
    listingsOut.zionCafe = {
      id,
      title: 'Zion Hill Café & Kitchen',
      vertical: 'restaurant_food',
      ownerEmail: spec.email,
    };

    await supabaseAdmin.from('listing_restaurant_profiles').upsert(
      {
        listing_id: id,
        hub_id: hubId,
        cuisines: ['Local Naga & Kuki-Zo', 'Café & Coffee', 'Momos & Noodles'],
        avg_cost_for_two_inr: 450,
        is_pure_veg: false,
        is_kitchen_open: true,
        prep_time_mins: 20,
        allow_takeaway: true,
        allow_pick_n_drop: true,
        allow_table_booking: true,
        max_table_party_size: 10,
        packaging_fee_inr: 15,
        min_order_inr: 100,
        pickup_instructions: 'Collect hot takeaway bags from Zion Café pickup window.',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'listing_id' }
    );

    const dishes = [
      {
        name: 'Smoked Pork & Bamboo Shoot Thali',
        categoryName: 'Signature Plates',
        description: 'Slow-smoked local pork simmered with fermented bamboo shoot, steamed rice & chili chutney.',
        dietType: 'non_veg' as const,
        basePriceInr: 260,
        isBestseller: true,
        isSpicy: true,
        imageUrl: 'https://picsum.photos/seed/zion-pork-thali/640/480',
        youtubeUrl: SAMPLE_YT.cafeDish,
        sortOrder: 1,
      },
      {
        name: 'Steamed Chicken Momos (8 pcs)',
        categoryName: 'Momos & Starters',
        description: 'Hand-folded juicy chicken momos served with roasted tomato-king chili dip.',
        dietType: 'non_veg' as const,
        basePriceInr: 135,
        isBestseller: true,
        isSpicy: true,
        imageUrl: 'https://picsum.photos/seed/zion-momos/640/480',
        sortOrder: 2,
      },
      {
        name: 'Hill Arabica Iced Latte',
        categoryName: 'Coffee & Coolers',
        description: 'Double-shot locally roasted Manipur Arabica poured over chilled milk and ice.',
        dietType: 'veg' as const,
        basePriceInr: 140,
        isBestseller: false,
        isSpicy: false,
        imageUrl: 'https://picsum.photos/seed/zion-latte/640/480',
        sortOrder: 3,
      },
      {
        name: 'Veg Hakka Noodles & Crispy Mushroom',
        categoryName: 'Wok & Bowls',
        description: 'Wok-tossed noodles with crisp oyster mushrooms, spring onions & sesame oil.',
        dietType: 'veg' as const,
        basePriceInr: 165,
        isBestseller: false,
        isSpicy: false,
        imageUrl: 'https://picsum.photos/seed/zion-noodles/640/480',
        sortOrder: 4,
      },
    ];
    for (const dish of dishes) {
      await upsertMenuItemByName(supabaseAdmin, id, hubId, dish, warnings);
    }
  }

  // 5.6 Owner Print → Lamka QuickPrint & Bindery (Print Rate Card + Pick N Drop + YouTube)
  {
    const spec = specById.get('owner_print')!;
    const paidUntil = paidUntilByOwnerKey.owner_print || addDaysIso(30);
    const id = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_print,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Lamka QuickPrint & Bindery',
        category: 'service',
        subcategory: 'Printing & Digital Desk',
        listingVertical: 'print_digital',
        rootKey: 'print_digital',
        locality: 'Tedim Road',
        address: 'Near Rayburn College Gate, Tedim Road, Lamka',
        lat: 24.3342,
        lng: 93.6811,
        shortDescription:
          'Online PDF printing, thesis binding, ID lamination & flex banner design with Pick N Drop.',
        description:
          'Upload PDFs from home, choose B&W/Color duplex or spiral binding, and pick up without waiting or dispatch via Pick N Drop.',
        coverImage: 'https://picsum.photos/seed/lamka-quickprint/960/640',
        galleryImages: ['https://picsum.photos/seed/lamka-quickprint/960/640'],
        youtubeUrls: [SAMPLE_YT.print],
        paidUntil,
        featureConfig: {
          print_order: true,
          pick_n_drop: true,
          enquiries: true,
        },
        customTags: ['print', 'xerox', 'binding', 'pick-n-drop'],
      },
      warnings
    );
    listingsOut.lamkaQuickPrint = {
      id,
      title: 'Lamka QuickPrint & Bindery',
      vertical: 'print_digital',
      ownerEmail: spec.email,
    };

    await supabaseAdmin.from('listing_print_profiles').upsert(
      {
        listing_id: id,
        hub_id: hubId,
        is_accepting_orders: true,
        supports_pick_n_drop: true,
        turnaround_badge: 'Ready in 15 mins',
        express_eta_mins: 15,
        max_file_size_mb: 25,
        pickup_instructions: 'Show 6-digit print code at QuickPrint Front Counter.',
        capabilities: {
          bw_print: true,
          color_print: true,
          duplex: true,
          spiral_binding: true,
          lamination: true,
          custom_design: true,
        },
        rate_card: {
          a4_bw_single: 2.5,
          a4_bw_duplex: 4,
          a4_color_single: 10,
          a4_color_duplex: 18,
          spiral_binding: 30,
          lamination_a4: 20,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'listing_id' }
    );
  }

  // 5.7 Owner Hotel → Hillcrest Homestay & Lodge (Hotel Profile + 2 Room Types + YouTube Tour)
  {
    const spec = specById.get('owner_hotel')!;
    const paidUntil = paidUntilByOwnerKey.owner_hotel || addDaysIso(90);
    const id = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_hotel,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Hillcrest Homestay & Lodge',
        category: 'Hotels & Stays',
        subcategory: 'Homestay & Boutique Lodge',
        listingVertical: 'hotel_stay',
        rootKey: 'hotel_stay',
        locality: 'Hill Town',
        address: 'Upper Hill Town View Lane, Churachandpur',
        lat: 24.3289,
        lng: 93.6762,
        shortDescription:
          'Quiet valley-view homestay with hot water, Wi-Fi, backup power & home-cooked breakfast.',
        description:
          'Welcoming Hill Town lodge for visiting families, NGO teams, and travellers featuring clean private rooms and easy nightly booking.',
        coverImage: 'https://picsum.photos/seed/hillcrest-homestay/960/640',
        galleryImages: [
          'https://picsum.photos/seed/hillcrest-homestay/960/640',
          'https://picsum.photos/seed/hillcrest-suite/960/640',
        ],
        youtubeUrls: [SAMPLE_YT.hotel],
        paidUntil,
        bookingEnabled: true,
        bookingMode: 'nightly_stay',
        customTags: ['homestay', 'hotel', 'hill-town', 'nightly-stay'],
      },
      warnings
    );
    listingsOut.hillcrestHomestay = {
      id,
      title: 'Hillcrest Homestay & Lodge',
      vertical: 'hotel_stay',
      ownerEmail: spec.email,
    };

    await supabaseAdmin.from('listing_hotel_profiles').upsert(
      {
        listing_id: id,
        hub_id: hubId,
        stay_type: 'homestay',
        check_in_time: '12:00 PM',
        check_out_time: '11:00 AM',
        amenities: {
          wifi: true,
          parking: true,
          hot_water: true,
          power_backup: true,
          ac: false,
          heater: true,
          in_house_kitchen: true,
          early_checkin: true,
        },
        house_rules: 'Quiet hours after 10:30 PM. Valid Govt Photo ID required at check-in.',
        cancellation_policy: 'Free cancellation up to 24 hours prior to check-in.',
        is_accepting_bookings: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'listing_id' }
    );

    await upsertBookingResourceByName(supabaseAdmin, id, hubId, {
      resourceVertical: 'hotel_stay',
      name: 'Deluxe Valley-View Double Room',
      description: 'Queen bed, attached western bath with geyser, balcony & complimentary Wi-Fi.',
      bookingUnit: 'nightly',
      slotDurationMins: 1440,
      openHour: 0,
      closeHour: 24,
      totalUnits: 4,
      maxGuests: 2,
      baseRateInr: 1800,
      peakRateInr: 2200,
      peakStartHour: null,
      advancePercent: 30,
      photos: ['https://picsum.photos/seed/hillcrest-deluxe/960/640'],
      sortOrder: 1,
    });

    await upsertBookingResourceByName(supabaseAdmin, id, hubId, {
      resourceVertical: 'hotel_stay',
      name: 'Family Hill Suite (4 Guests)',
      description: 'Two queen beds, lounge seating, electric kettle & valley sunrise view.',
      bookingUnit: 'nightly',
      slotDurationMins: 1440,
      openHour: 0,
      closeHour: 24,
      totalUnits: 2,
      maxGuests: 4,
      baseRateInr: 3200,
      peakRateInr: 3600,
      peakStartHour: null,
      advancePercent: 30,
      photos: ['https://picsum.photos/seed/hillcrest-suite/960/640'],
      sortOrder: 2,
    });
  }

  // 5.8 Owner Real Estate (+5 Property Slots) → Agency Storefront + 2 Verified Property Listings
  {
    const spec = specById.get('owner_realestate')!;
    const paidUntil = paidUntilByOwnerKey.owner_realestate || addDaysIso(360);

    // Agency Storefront
    const agencyId = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_realestate,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Bible Hill Patta Realty',
        // Agency storefront stays in the `general` vertical (no category_id); label it with
        // the canonical L1 display name instead of a hardcoded legacy string.
        category: 'Real Estate & Land Plots',
        subcategory: 'Property Agency',
        listingVertical: 'general',
        rootKey: 'general',
        locality: 'Bible Hill',
        address: 'Bible Hill Junction Office, Rengkai Road, Lamka',
        lat: 24.3264,
        lng: 93.6914,
        shortDescription:
          'Verified Patta land & residential property consultancy serving Churachandpur.',
        description:
          'Licensed local property advisors assisting with Patta verification, GPS plot demarcation, residential rentals, and guided site visits.',
        coverImage: 'https://picsum.photos/seed/bible-hill-realty/960/640',
        galleryImages: ['https://picsum.photos/seed/bible-hill-realty/960/640'],
        youtubeUrls: [SAMPLE_YT.realEstate],
        paidUntil,
        customTags: ['real-estate-agency', 'patta', 'bible-hill'],
      },
      warnings
    );
    listingsOut.bibleHillRealty = {
      id: agencyId,
      title: 'Bible Hill Patta Realty',
      vertical: 'general',
      ownerEmail: spec.email,
    };

    // Property 1: Sale Patta Plot with Boundary Polygon + YouTube Video
    const salePlotPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [93.6908, 24.3258],
          [93.6919, 24.3258],
          [93.6919, 24.3268],
          [93.6908, 24.3268],
          [93.6908, 24.3258],
        ],
      ],
    };
    const salePlotId = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_realestate,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Bible Hill Corner Patta Plot (17,462 sq.ft)',
        category: 'Plots & Land for Sale',
        categorySlug: 'plots_land_sale',
        subcategory: 'Residential Land / Plot',
        listingVertical: 'real_estate',
        rootKey: 'real_estate',
        locality: 'Bible Hill',
        address: 'Upper Bible Hill Corner Road, Churachandpur',
        lat: 24.3263,
        lng: 93.6913,
        shortDescription:
          'Clear-title Patta corner plot with 20ft road access, boundary map & site tour video.',
        description:
          'East-facing elevated residential Patta plot in Bible Hill with motorable approach road, electricity pole frontage, and verified GPS polygon.',
        coverImage: 'https://picsum.photos/seed/bible-hill-plot/960/640',
        galleryImages: [
          'https://picsum.photos/seed/bible-hill-plot/960/640',
          'https://picsum.photos/seed/bible-hill-view/960/640',
        ],
        youtubeUrls: [SAMPLE_YT.realEstate],
        paidUntil,
        realEstateDetails: {
          transactionType: 'sale',
          propertyType: 'plot',
          priceInr: 4200000,
          areaSqft: 17462,
          pricePerSqft: 241,
          tenure: 'Freehold Patta',
          ownershipLabel: 'Verified Clear Patta',
          roadWidthFt: 20,
          facing: 'East',
          boundaryGeojson: salePlotPolygon,
          utilities: ['Electricity Pole', 'Water Pipeline', '20ft Road Access'],
          amenities: ['Corner Plot', 'Hill View', 'School Nearby'],
        },
        customTags: ['for-sale', 'patta-plot', 'polygon-verified'],
      },
      warnings
    );
    listingsOut.bibleHillPlot = {
      id: salePlotId,
      title: 'Bible Hill Corner Patta Plot (17,462 sq.ft)',
      vertical: 'real_estate',
      ownerEmail: spec.email,
    };

    // Property 2: House for Rent
    const rentHouseId = await upsertListingByTitle(
      supabaseAdmin,
      {
        ownerId: userIdByKey.owner_realestate,
        ownerName: spec.fullName,
        ownerEmail: spec.email,
        ownerPhone: spec.phone,
        hubId,
        title: 'Tuibong 3BHK Family House for Rent',
        category: 'Houses & Flats for Rent',
        categorySlug: 'houses_apartments_rent',
        subcategory: 'House for Rent',
        listingVertical: 'real_estate',
        rootKey: 'real_estate',
        locality: 'Tuibong',
        address: 'Peace Ground Lane, Tuibong, Churachandpur',
        lat: 24.3441,
        lng: 93.6932,
        shortDescription: 'Spacious 3BHK independent house with car parking & 24/7 water supply.',
        description:
          'Well-ventilated 3BHK ground-floor house in peaceful Tuibong neighbourhood with gated parking, solar inverter backup, and attached bathrooms.',
        coverImage: 'https://picsum.photos/seed/tuibong-3bhk-rent/960/640',
        galleryImages: ['https://picsum.photos/seed/tuibong-3bhk-rent/960/640'],
        youtubeUrls: [],
        paidUntil,
        realEstateDetails: {
          transactionType: 'rent',
          propertyType: 'house',
          priceInr: 14500,
          monthlyRentInr: 14500,
          depositInr: 29000,
          bedrooms: 3,
          bathrooms: 2,
          areaSqft: 1450,
          furnishing: 'Semi-Furnished',
          utilities: ['24/7 Water Tank', 'Inverter Backup', 'Gated Parking'],
          amenities: ['Quiet Street', 'Family Friendly', 'Near Market'],
        },
        customTags: ['for-rent', '3bhk', 'tuibong'],
      },
      warnings
    );
    listingsOut.tuibongRentHouse = {
      id: rentHouseId,
      title: 'Tuibong 3BHK Family House for Rent',
      vertical: 'real_estate',
      ownerEmail: spec.email,
    };
  }

  // ── 6. Seed 2 Published Community Bulletins for Advertiser ──────────────────
  const bulletinsOut: V40SeedResult['bulletins'] = [];
  {
    const advSpec = specById.get('advertiser_bulletin')!;
    const advPaidUntil = paidUntilByOwnerKey.advertiser_bulletin || addDaysIso(30);

    const b1Id = await upsertBulletinByTitle(supabaseAdmin, {
      authorId: userIdByKey.advertiser_bulletin,
      hubId,
      title: 'Lamka Youth Football Cup & Community Fair 2026',
      category: 'event',
      excerpt: 'District-wide 7-a-side youth tournament, food stalls & live music at Peace Ground.',
      bodyText:
        'Register your locality squad before Friday! Open to U-21 and senior teams across Churachandpur with live highlight reels, local artisans, and community stalls.',
      locality: 'Tuibong',
      imageUrl: 'https://picsum.photos/seed/lamka-youth-cup/960/540',
      youtubeVideoId: SAMPLE_YT.bulletinVideoId,
      phone: advSpec.phone,
      paidUntil: advPaidUntil,
    });
    bulletinsOut.push({
      id: b1Id,
      title: 'Lamka Youth Football Cup & Community Fair 2026',
      hasYoutube: true,
    });

    const b2Id = await upsertBulletinByTitle(supabaseAdmin, {
      authorId: userIdByKey.advertiser_bulletin,
      hubId,
      title: 'Churachandpur Career & Digital Skills Workshop — Free Entry',
      category: 'announcement',
      excerpt: 'Two-day hands-on workshop on local e-commerce, design & digital bookkeeping.',
      bodyText:
        'Join mentors and small business founders at Central Lamka Community Hall for practical sessions on UPI bookkeeping, graphic design, and customer operations.',
      locality: 'Central Lamka',
      imageUrl: 'https://picsum.photos/seed/lamka-skills-workshop/960/540',
      youtubeVideoId: null,
      phone: advSpec.phone,
      paidUntil: advPaidUntil,
    });
    bulletinsOut.push({
      id: b2Id,
      title: 'Churachandpur Career & Digital Skills Workshop — Free Entry',
      hasYoutube: false,
    });
  }

  // ── 7. Seed 2 Active Staff Delegations (Dorcas Mart + Zion Hill Café) ───────
  const staffDelegationsOut: V40SeedResult['staffDelegations'] = [];
  const delegationConfigs = [
    {
      staffKey: 'staff_shop',
      ownerKey: 'owner_shop',
      listingId: listingsOut.dorcasMart.id,
      listingTitle: listingsOut.dorcasMart.title,
      permissions: ['pos_counter', 'manage_orders', 'manage_inventory', 'edit_details'],
      verticalScopes: {
        pos_counter: true,
        kitchen_shop: true,
        orders: true,
        catalogue_stock: true,
        enquiries: true,
      },
    },
    {
      staffKey: 'staff_cafe',
      ownerKey: 'owner_restaurant',
      listingId: listingsOut.zionCafe.id,
      listingTitle: listingsOut.zionCafe.title,
      permissions: ['manage_orders', 'manage_bookings', 'reply_enquiries'],
      verticalScopes: {
        kitchen_shop: true,
        booking_desk: true,
        enquiries: true,
      },
    },
  ];

  for (const cfg of delegationConfigs) {
    const staffSpec = specById.get(cfg.staffKey)!;
    const staffId = userIdByKey[cfg.staffKey];
    const ownerId = userIdByKey[cfg.ownerKey];
    const nowIso = new Date().toISOString();

    const { data: existingDel } = await supabaseAdmin
      .from('staff_delegations')
      .select('id')
      .eq('listing_id', cfg.listingId)
      .eq('staff_id', staffId)
      .limit(1)
      .maybeSingle();

    const delPayload = {
      listing_id: cfg.listingId,
      staff_id: staffId,
      owner_id: ownerId,
      granted_by_owner_id: ownerId,
      staff_name: staffSpec.fullName,
      staff_email: staffSpec.email,
      assigned_listing_ids: [cfg.listingId],
      permissions: cfg.permissions,
      vertical_scopes: cfg.verticalScopes,
      status: 'active',
      accepted_at: nowIso,
      responded_at: nowIso,
      updated_at: nowIso,
    };

    let delId: string;
    if (existingDel?.id) {
      delId = existingDel.id;
      const { error } = await supabaseAdmin
        .from('staff_delegations')
        .update(delPayload)
        .eq('id', delId);
      if (error) {
        throw new Error(`staff_delegations update(${staffSpec.email}) failed: ${error.message}`);
      }
    } else {
      const { data: createdDel, error } = await supabaseAdmin
        .from('staff_delegations')
        .insert(delPayload)
        .select('id')
        .single();
      if (error || !createdDel?.id) {
        throw new Error(
          `staff_delegations insert(${staffSpec.email}) failed: ${error?.message || 'no id'}`
        );
      }
      delId = createdDel.id;
    }

    staffDelegationsOut.push({
      id: delId,
      staffEmail: staffSpec.email,
      listingTitle: cfg.listingTitle,
    });
  }

  return {
    ok: true,
    seededAt,
    hubId,
    hubSlug: 'churachandpur',
    personasCount: V40_PERSONA_SPECS.length,
    personas: personasOut,
    listings: listingsOut,
    subscriptions: subscriptionsOut,
    bulletins: bulletinsOut,
    staffDelegations: staffDelegationsOut,
    drivers: driversOut,
    warnings,
  };
}
